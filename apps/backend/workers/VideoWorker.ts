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
import { publishVideoProgress } from "../src/services/progress-publisher.js";
import type {
    VideoProcessingStatus,
    VideoProgressResult,
    VideoStep,
} from "../src/types/progress.js";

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
// Run from source, this file is in workers/; compiled, it's in dist/workers/.
// Find the backend root by locating the python processor from either place.
const backendDirectory =
    [resolve(workerDirectory, ".."), resolve(workerDirectory, "..", "..")].find(
        (candidate) => existsSync(join(candidate, "python", "processor.py"))
    ) ?? resolve(workerDirectory, "..");

const processorPath = join(backendDirectory, "python", "processor.py");

const virtualEnvPython = join(backendDirectory, ".venv", "bin", "python");

const pythonExecutable =
    process.env.PYTHON_EXECUTABLE ||
    (existsSync(virtualEnvPython) ? virtualEnvPython : "python");

/**
 * How the overall 0-100 progress is split across the pipeline:
 *
 *   0       queued (set by the API)
 *   5-15    downloading_video
 *   18-25   extracting_audio
 *   28-60   transcribing (Whisper, reported per segment)
 *   62-92   removing_stutters (detection + ffmpeg render)
 *   94-99   uploading
 *   100     done
 */
const RANGE = {
    downloadStart: 5,
    downloadEnd: 15,
    transcribeStart: 28,
    transcribeEnd: 60,
    renderStart: 66,
    renderEnd: 92,
    uploadStart: 94,
    uploadEnd: 99,
} as const;

/** Python processor events that map to a fixed point in the pipeline. */
const PYTHON_STAGES: Record<
    string,
    { progress: number; step: VideoStep; message: string }
> = {
    extracting_audio: {
        progress: 18,
        step: "extracting_audio",
        message: "Extracting audio track",
    },
    audio_extracted: {
        progress: 22,
        step: "extracting_audio",
        message: "Audio extracted",
    },
    loading_model: {
        progress: 25,
        step: "transcribing",
        message: "Loading speech recognition model",
    },
    transcribing: {
        progress: RANGE.transcribeStart,
        step: "transcribing",
        message: "Transcribing speech",
    },
    transcription_complete: {
        progress: RANGE.transcribeEnd,
        step: "transcribing",
        message: "Transcription complete",
    },
    repetition_detection_complete: {
        progress: 62,
        step: "removing_stutters",
        message: "Detecting stutters",
    },
    editing_video: {
        progress: RANGE.renderStart,
        step: "removing_stutters",
        message: "Removing stutters and rendering video",
    },
    video_rendered: {
        progress: RANGE.renderEnd,
        step: "removing_stutters",
        message: "Video rendered",
    },
    processing_complete: {
        progress: 93,
        step: "removing_stutters",
        message: "Processing complete",
    },
};

const lerp = (from: number, to: number, percent: number) =>
    from + ((to - from) * Math.max(0, Math.min(100, percent))) / 100;

interface ReportOptions {
    status?: VideoProcessingStatus;
    result?: VideoProgressResult;
    /** Skip the processingProgress write when the caller already updated the row. */
    skipDb?: boolean;
    /** Allow progress to move backwards (used for the FAILED snapshot). */
    allowDecrease?: boolean;
}

/**
 * Pushes progress to BullMQ, Postgres and Redis Pub/Sub.
 *
 * Reports are serialized through a promise chain so they always arrive in
 * order, and duplicate or backwards updates within a job attempt are dropped.
 * Publishing failures are logged and never fail the job.
 */
class ProgressReporter {
    private lastProgress = -1;
    private lastStep: VideoStep | null = null;
    private lastMessage: string | undefined;
    private chain: Promise<void> = Promise.resolve();

    constructor(
        private readonly job: Job<VideoJobData>,
        private readonly videoId: string,
        private readonly userId: string
    ) {}

    get progress() {
        return Math.max(0, this.lastProgress);
    }

    get step() {
        return this.lastStep;
    }

    /** Wait for every queued report to finish. */
    flush(): Promise<void> {
        return this.chain;
    }

    report(
        progress: number,
        step: VideoStep,
        message: string,
        options: ReportOptions = {}
    ): Promise<void> {
        this.chain = this.chain.then(() =>
            this.send(progress, step, message, options)
        );

        return this.chain;
    }

    private async send(
        rawProgress: number,
        step: VideoStep,
        message: string,
        options: ReportOptions
    ) {
        const status = options.status ?? "PROCESSING";
        const rounded = Math.max(0, Math.min(100, Math.round(rawProgress)));
        const progress = options.allowDecrease
            ? rounded
            : Math.max(this.lastProgress, rounded);

        const changed =
            progress !== this.lastProgress ||
            step !== this.lastStep ||
            message !== this.lastMessage ||
            status !== "PROCESSING";

        if (!changed) return;

        this.lastProgress = progress;
        this.lastStep = step;
        this.lastMessage = message;

        try {
            await this.job.updateProgress(progress);

            if (!options.skipDb) {
                // Never touch a row that already reached a final state.
                await prisma.video.updateMany({
                    where: {
                        id: this.videoId,
                        userId: this.userId,
                        status: "PROCESSING",
                    },
                    data: { processingProgress: progress },
                });
            }
        } catch (error) {
            console.error("Failed to persist video progress:", error);
        }

        try {
            await publishVideoProgress({
                videoId: this.videoId,
                userId: this.userId,
                progress,
                status,
                step,
                message,
                result: options.result,
            });
        } catch (error) {
            // A Redis publishing failure must not fail video processing.
            console.error("Failed to publish video progress:", error);
        }
    }
}

interface ProcessorResult {
    stuttersRemoved: number;
}

async function runPythonProcessor(
    inputPath: string,
    outputPath: string,
    reporter: ProgressReporter
): Promise<ProcessorResult> {
    if (!existsSync(processorPath)) {
        throw new Error(`Python processor not found: ${processorPath}`);
    }

    console.log("Starting Python processor...");
    console.log("Python executable:", pythonExecutable);
    console.log("Processor:", processorPath);

    const child = spawn(pythonExecutable, [processorPath, inputPath, outputPath], {
        cwd: backendDirectory,
        stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
        // Keep only the tail so a noisy process can't grow memory unbounded.
        stderr = (stderr + chunk).slice(-10_000);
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

    let stuttersRemoved = 0;
    let processorError: string | undefined;

    for await (const line of lines) {
        if (!line.trim()) continue;

        let event: Record<string, unknown>;

        try {
            event = JSON.parse(line);
        } catch {
            console.log("[Python processor output]", line);
            continue;
        }

        const name = typeof event.event === "string" ? event.event : "";
        const percent = typeof event.percent === "number" ? event.percent : 0;

        if (name === "transcribing_progress") {
            await reporter.report(
                lerp(RANGE.transcribeStart, RANGE.transcribeEnd, percent),
                "transcribing",
                `Transcribing speech (${percent}%)`
            );
            continue;
        }

        if (name === "rendering_progress") {
            await reporter.report(
                lerp(RANGE.renderStart, RANGE.renderEnd, percent),
                "removing_stutters",
                `Removing stutters and rendering video (${percent}%)`
            );
            continue;
        }

        // Don't log the full transcript, it can be very large.
        const { words: _words, candidates: _candidates, ...loggable } = event;
        console.log("[Python processor]", loggable);

        if (name === "error") {
            processorError =
                typeof event.message === "string" ? event.message : "Unknown error";
            console.error("Python processor reported an error:", processorError);
            continue;
        }

        if (name === "video_rendered" && typeof event.cuts === "number") {
            stuttersRemoved = event.cuts;
        }

        const stage = PYTHON_STAGES[name];

        if (!stage) continue;

        let message = stage.message;

        if (
            name === "repetition_detection_complete" &&
            typeof event.candidate_count === "number"
        ) {
            const count = event.candidate_count;
            message = `Found ${count} stutter${count === 1 ? "" : "s"}`;
        }

        await reporter.report(stage.progress, stage.step, message);
    }

    const exitCode = await exitPromise;

    if (exitCode !== 0) {
        throw new Error(
            `Python processor exited with code ${exitCode}. ${
                processorError ?? stderr
            }`
        );
    }

    const outputStats = await stat(outputPath);

    if (outputStats.size === 0) {
        throw new Error("Python processor produced an empty output file");
    }

    console.log("Python processing completed:", outputPath);
    console.log("Processed file size:", outputStats.size, "bytes");

    return { stuttersRemoved };
}

const videoWorker = new Worker<VideoJobData>(
    VIDEO_QUEUE_NAME,
    async (job: Job<VideoJobData>) => {
        const { videoId, storageKey, userId } = job.data;
        const reporter = new ProgressReporter(job, videoId, userId);
        const attempts = job.opts.attempts ?? 1;
        const attempt = job.attemptsMade + 1;

        console.log("======================================");
        console.log("Processing video job:", job.id);
        console.log("Video ID:", videoId);
        console.log(`Attempt ${attempt} of ${attempts}`);
        console.log("======================================");

        let workspace: string | undefined;

        try {
            const updated = await prisma.video.updateMany({
                where: { id: videoId, userId, storageKey },
                data: {
                    status: "PROCESSING",
                    processingProgress: RANGE.downloadStart,
                },
            });

            if (updated.count === 0) {
                throw new Error("Video record not found or ownership mismatch");
            }

            await reporter.report(
                RANGE.downloadStart,
                "downloading_video",
                attempt > 1
                    ? `Downloading original video (attempt ${attempt} of ${attempts})`
                    : "Downloading original video",
                { skipDb: true }
            );

            const download = await downloadOriginalVideo({
                videoId,
                storageKey,
                userId,
            });

            workspace = download.workspace;

            console.log("Original video downloaded:", download.filePath);
            console.log("Original size:", download.fileSize, "bytes");

            await reporter.report(
                RANGE.downloadEnd,
                "downloading_video",
                "Original video downloaded"
            );

            const outputPath = join(workspace, "processed.mp4");

            const { stuttersRemoved } = await runPythonProcessor(
                download.filePath,
                outputPath,
                reporter
            );

            console.log("Uploading processed video...");

            await reporter.report(
                RANGE.uploadStart,
                "uploading",
                "Uploading processed video"
            );

            const upload = await uploadProcessedVideo({
                filePath: outputPath,
                videoId,
                userId,
                onProgress: (fraction) => {
                    const percent = Math.floor(fraction * 100);

                    void reporter.report(
                        lerp(RANGE.uploadStart, RANGE.uploadEnd, percent),
                        "uploading",
                        `Uploading processed video (${percent}%)`
                    );
                },
            });

            console.log("Processed video uploaded:", upload.processedStorageKey);
            console.log("Processed size:", upload.fileSize, "bytes");

            // Upload progress reports are fire-and-forget; let them land before
            // the final state so none of them can overwrite it.
            await reporter.flush();

            await prisma.video.updateMany({
                where: { id: videoId, userId, storageKey },
                data: {
                    status: "COMPLETED",
                    processedStorageKey: upload.processedStorageKey,
                    processingProgress: 100,
                },
            });

            // The WebSocket server attaches a playback URL to this event.
            await reporter.report(100, "done", "Done!", {
                status: "COMPLETED",
                skipDb: true,
                result: { stuttersRemoved },
            });

            console.log("Video processing completed successfully.");

            return {
                success: true,
                videoId,
                processedStorageKey: upload.processedStorageKey,
                fileSize: upload.fileSize,
                stuttersRemoved,
            };
        } catch (error) {
            const isFinalAttempt = attempt >= attempts;

            console.error("Video processing failed:", error);

            if (isFinalAttempt) {
                try {
                    await prisma.video.updateMany({
                        where: { id: videoId, userId, storageKey },
                        data: { status: "FAILED" },
                    });
                } catch (dbError) {
                    console.error("Failed to mark video FAILED:", dbError);
                }

                await reporter.report(
                    reporter.progress,
                    "failed",
                    "Video processing failed after all retry attempts",
                    { status: "FAILED", skipDb: true, allowDecrease: true }
                );

                console.error("All retry attempts exhausted. Video marked FAILED.");
            } else {
                await reporter.report(
                    reporter.progress,
                    "retrying",
                    `Attempt ${attempt} of ${attempts} failed, retrying shortly`,
                    { skipDb: true }
                );

                console.log(
                    `Attempt ${attempt} of ${attempts} failed. BullMQ will retry.`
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
