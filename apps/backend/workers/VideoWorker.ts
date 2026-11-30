
import "dotenv/config";

import { Job, Worker } from "bullmq";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import prisma from "../src/config/prisma.js";
import { VIDEO_QUEUE_NAME } from "../src/queues/video.queue.js";
import redisConnection from "../src/utils/redis.js";

import {
    cleanupWorkspace,
    downloadOriginalVideo,
    uploadProcessedVideo,
} from "./utils/videoStorage.js";

interface VideoJobData {
    videoId: string;
    storageKey: string;
    userId: string;
}

const workerDirectory = dirname(fileURLToPath(import.meta.url));
const backendDirectory = resolve(workerDirectory, "..");

const processorPath = join(
    backendDirectory,
    "python",
    "processor.py"
);

const virtualEnvPython = join(
    backendDirectory,
    ".venv",
    "bin",
    "python"
);

const pythonExecutable =
    process.env.PYTHON_EXECUTABLE ||
    (existsSync(virtualEnvPython) ? virtualEnvPython : "python");

async function runPythonProcessor(
    inputPath: string,
    outputPath: string,
    job: Job<VideoJobData>,
    videoId: string,
    userId: string
) {
    if (!existsSync(processorPath)) {
        throw new Error(`Python processor not found: ${processorPath}`);
    }

    console.log("Starting Python processor...");
    console.log("Python executable:", pythonExecutable);
    console.log("Processor:", processorPath);

    const child = spawn(
        pythonExecutable,
        [processorPath, inputPath, outputPath],
        {
            cwd: backendDirectory,
            stdio: ["ignore", "pipe", "pipe"],
        }
    );

    let stderr = "";

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        process.stderr.write(chunk);
    });

    const exitPromise = new Promise<number>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code) => resolve(code ?? -1));
    });

    const lines = createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
    });

    for await (const line of lines) {
        if (!line.trim()) continue;

        try {
            const event = JSON.parse(line);

            console.log("[Python processor]", event);

            const progressByEvent: Record<string, number> = {
                extracting_audio: 35,
                audio_extracted: 40,
                loading_model: 45,
                transcribing: 55,
                transcription_complete: 65,
                repetition_detection_complete: 70,
                editing_video: 75,
                video_rendered: 95,
                processing_complete: 98,
            };

            const progress = progressByEvent[event.event];

            if (progress !== undefined) {
                await job.updateProgress(progress);

                await prisma.video.updateMany({
                    where: { id: videoId, userId },
                    data: { processingProgress: progress },
                });
            }

            if (event.event === "error") {
                console.error("Python processor reported an error:", event);
            }
        } catch (error) {
            console.log("[Python processor output]", line);
        }
    }

    const exitCode = await exitPromise;

    if (exitCode !== 0) {
        throw new Error(
            `Python processor exited with code ${exitCode}. ${stderr}`
        );
    }

    const outputStats = await stat(outputPath);

    if (outputStats.size === 0) {
        throw new Error("Python processor produced an empty output file");
    }

    console.log("Python processing completed:", outputPath);
    console.log("Processed file size:", outputStats.size, "bytes");
}

const videoWorker = new Worker<VideoJobData>(
    VIDEO_QUEUE_NAME,
    async (job: Job<VideoJobData>) => {
        const { videoId, storageKey, userId } = job.data;

        console.log("======================================");
        console.log("Processing video job:", job.id);
        console.log("Video ID:", videoId);
        console.log("======================================");

        let workspace: string | undefined;

        try {
            const video = await prisma.video.findFirst({
                where: {
                    id: videoId,
                    userId,
                    storageKey,
                },
            });

            if (!video) {
                throw new Error(
                    "Video record not found or ownership mismatch"
                );
            }

            await prisma.video.updateMany({
                where: {
                    id: videoId,
                    userId,
                    storageKey,
                },
                data: {
                    status: "PROCESSING",
                    processingProgress: 10,
                },
            });

            await job.updateProgress(10);

            console.log("Downloading original video from R2...");

            const download = await downloadOriginalVideo({
                videoId,
                storageKey,
                userId,
            });

            workspace = download.workspace;

            console.log("Original video downloaded:", download.filePath);
            console.log("Original size:", download.fileSize, "bytes");

            await prisma.video.updateMany({
                where: { id: videoId, userId },
                data: { processingProgress: 30 },
            });

            const outputPath = join(workspace, "processed.mp4");

            await runPythonProcessor(
                download.filePath,
                outputPath,
                job,
                videoId,
                userId
            );

            console.log("Uploading processed video to R2...");

            const upload = await uploadProcessedVideo({
                filePath: outputPath,
                videoId,
                userId,
            });

            console.log("Processed video uploaded:", upload.processedStorageKey);
            console.log("Processed size:", upload.fileSize, "bytes");

            await job.updateProgress(99);

            await prisma.video.updateMany({
                where: {
                    id: videoId,
                    userId,
                    storageKey,
                },
                data: {
                    status: "COMPLETED",
                    processedStorageKey: upload.processedStorageKey,
                    processingProgress: 100,
                },
            });

            await job.updateProgress(100);

            console.log("Video processing completed successfully.");

            return {
                success: true,
                videoId,
                processedStorageKey: upload.processedStorageKey,
                fileSize: upload.fileSize,
            };
        } catch (error) {
            const attempts = job.opts.attempts ?? 1;
            const isFinalAttempt = job.attemptsMade + 1 >= attempts;

            console.error("Video processing failed:", error);

            if (isFinalAttempt) {
                await prisma.video.updateMany({
                    where: {
                        id: videoId,
                        userId,
                        storageKey,
                    },
                    data: {
                        status: "FAILED",
                    },
                });

                console.error("All retry attempts exhausted. Video marked FAILED.");
            } else {
                console.log(
                    `Attempt ${job.attemptsMade + 1} of ${attempts} failed. BullMQ will retry.`
                );
            }

            throw error;
        } finally {
            if (workspace) {
                try {
                    await cleanupWorkspace(workspace);
                    console.log("Temporary workspace cleaned up.");
                } catch (cleanupError) {
                    console.error("Workspace cleanup failed:", cleanupError);
                }
            }
        }
    },
    {
        connection: redisConnection,
        concurrency: 1,
    }
);

videoWorker.on("completed", (job, result) => {
    console.log(`Job ${job.id} completed:`, result);
});

videoWorker.on("failed", (job, error) => {
    console.error(`Job ${job?.id} failed:`, error.message);
});

console.log(`Video worker listening on queue: ${VIDEO_QUEUE_NAME}`);
