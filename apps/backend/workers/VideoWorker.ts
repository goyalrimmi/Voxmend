import "dotenv/config";

import { Job, UnrecoverableError, Worker } from "bullmq";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import prisma from "../src/config/prisma.js";
import {
    PROCESS_VIDEO_JOB,
    RENDER_VIDEO_JOB,
    VIDEO_QUEUE_NAME,
    type VideoJobData,
} from "../src/queues/video.queue.js";
import redisConnection from "../src/utils/redis.js";
import {
    clearVideoProgress,
    publishVideoProgress,
} from "../src/services/progress-publisher.js";
import type {
    VideoProcessingStatus,
    VideoProgressResult,
    VideoStep,
} from "../src/types/progress.js";
import { parseCuts, parseTranscript, type VideoCut } from "../src/types/cuts.js";

import {
    cleanupWorkspace,
    deleteStoredObject,
    downloadOriginalVideo,
    uploadProcessedVideo,
} from "./utils/videoStorage.js";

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

/** Where each phase sits on the overall 0-100 progress scale. */
interface ProgressRanges {
    downloadStart: number;
    downloadEnd: number;
    transcribeStart: number;
    transcribeEnd: number;
    renderStart: number;
    renderEnd: number;
    uploadStart: number;
    uploadEnd: number;
}

/**
 * process-video job:
 *
 *   0       queued (set by the API)
 *   5-15    downloading_video
 *   18-25   extracting_audio
 *   28-60   transcribing (Whisper, reported per segment)
 *   62      stutters detected -> REVIEW, or keep going:
 *   66-92   removing_stutters (ffmpeg render)
 *   94-99   uploading
 *   100     done
 */
const PROCESS_RANGES: ProgressRanges = {
    downloadStart: 5,
    downloadEnd: 15,
    transcribeStart: 28,
    transcribeEnd: 60,
    renderStart: 66,
    renderEnd: 92,
    uploadStart: 94,
    uploadEnd: 99,
};

/** render-video job: no transcription, so rendering gets most of the bar. */
const RENDER_RANGES: ProgressRanges = {
    downloadStart: 5,
    downloadEnd: 15,
    transcribeStart: 15,
    transcribeEnd: 15,
    renderStart: 20,
    renderEnd: 92,
    uploadStart: 94,
    uploadEnd: 99,
};

/** Python processor events that map to a fixed point in the pipeline. */
function stageFor(
    name: string,
    ranges: ProgressRanges
): { progress: number; step: VideoStep; message: string } | undefined {
    switch (name) {
        case "extracting_audio":
            return { progress: 18, step: "extracting_audio", message: "Extracting audio track" };
        case "audio_extracted":
            return { progress: 22, step: "extracting_audio", message: "Audio extracted" };
        case "loading_model":
            return { progress: 25, step: "transcribing", message: "Loading speech recognition model" };
        case "transcribing":
            return { progress: ranges.transcribeStart, step: "transcribing", message: "Transcribing speech" };
        case "transcription_complete":
            return { progress: ranges.transcribeEnd, step: "transcribing", message: "Transcription complete" };
        case "repetition_detection_complete":
            return { progress: 62, step: "removing_stutters", message: "Detecting stutters" };
        case "editing_video":
            return { progress: ranges.renderStart, step: "removing_stutters", message: "Removing stutters and rendering video" };
        case "video_rendered":
            return { progress: ranges.renderEnd, step: "removing_stutters", message: "Video rendered" };
        default:
            return undefined;
    }
}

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
    private stopped = false;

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

    /** Drop every report from now on (the video no longer exists). */
    stop() {
        this.stopped = true;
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
        if (this.stopped) return;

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

/** The user deleted the video while a job for it was running. */
class VideoDeletedError extends UnrecoverableError {
    constructor() {
        super("Video was deleted");
        this.name = "VideoDeletedError";
    }
}

async function videoExists(videoId: string) {
    return (await prisma.video.count({ where: { id: videoId } })) > 0;
}

/** How often to check whether the video was deleted during processing. */
const DELETION_CHECK_MS = 3000;

interface ProcessorResult {
    stuttersRemoved: number;
    outputDuration?: number;
}

async function runPythonProcessor(
    videoId: string,
    args: string[],
    reporter: ProgressReporter,
    ranges: ProgressRanges
): Promise<ProcessorResult> {
    if (!existsSync(processorPath)) {
        throw new Error(`Python processor not found: ${processorPath}`);
    }

    console.log("Starting Python processor:", args[0]);
    console.log("Python executable:", pythonExecutable);

    const child = spawn(pythonExecutable, [processorPath, ...args], {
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

    // Stop early if the user deletes the video mid-run.
    let deleted = false;
    const deletionCheck = setInterval(() => {
        videoExists(videoId)
            .then((exists) => {
                if (exists || deleted) return;

                deleted = true;
                console.log("Video was deleted, stopping the processor.");
                child.kill("SIGTERM");
            })
            .catch(() => undefined);
    }, DELETION_CHECK_MS);

    try {
        return await readProcessorOutput(
            child,
            exitPromise,
            reporter,
            ranges,
            () => stderr
        );
    } catch (error) {
        throw deleted ? new VideoDeletedError() : error;
    } finally {
        clearInterval(deletionCheck);
    }
}

async function readProcessorOutput(
    child: ReturnType<typeof spawn>,
    exitPromise: Promise<number>,
    reporter: ProgressReporter,
    ranges: ProgressRanges,
    getStderr: () => string
): Promise<ProcessorResult> {

    const lines = createInterface({
        input: child.stdout!,
        crlfDelay: Infinity,
    });

    const result: ProcessorResult = { stuttersRemoved: 0 };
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
                lerp(ranges.transcribeStart, ranges.transcribeEnd, percent),
                "transcribing",
                `Transcribing speech (${percent}%)`
            );
            continue;
        }

        if (name === "rendering_progress") {
            await reporter.report(
                lerp(ranges.renderStart, ranges.renderEnd, percent),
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

        if (name === "video_rendered") {
            if (typeof event.cuts === "number") result.stuttersRemoved = event.cuts;
            if (typeof event.output_duration === "number") {
                result.outputDuration = event.output_duration;
            }
        }

        const stage = stageFor(name, ranges);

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
                processorError ?? getStderr()
            }`
        );
    }

    return result;
}

interface JobContext {
    job: Job<VideoJobData>;
    reporter: ProgressReporter;
    attempt: number;
    attempts: number;
    /** Register the temp directory so it is removed when the job ends. */
    useWorkspace: (path: string) => void;
}

/** Download the original into a fresh workspace, reporting progress. */
async function downloadForJob(ctx: JobContext, ranges: ProgressRanges) {
    const { videoId, storageKey, userId } = ctx.job.data;

    await ctx.reporter.report(
        ranges.downloadStart,
        "downloading_video",
        ctx.attempt > 1
            ? `Downloading original video (attempt ${ctx.attempt} of ${ctx.attempts})`
            : "Downloading original video",
        { skipDb: true }
    );

    const download = await downloadOriginalVideo({ videoId, storageKey, userId });

    ctx.useWorkspace(download.workspace);

    console.log("Original video downloaded:", download.filePath);
    console.log("Original size:", download.fileSize, "bytes");

    await ctx.reporter.report(
        ranges.downloadEnd,
        "downloading_video",
        "Original video downloaded"
    );

    return download;
}

/** Render with the enabled cuts, upload the result and mark the video COMPLETED. */
async function renderAndPublish(
    ctx: JobContext,
    input: { filePath: string; workspace: string },
    cuts: VideoCut[],
    duration: number | null,
    ranges: ProgressRanges
) {
    const { videoId, storageKey, userId } = ctx.job.data;
    const enabled = cuts.filter((cut) => cut.enabled);

    const cutsPath = join(input.workspace, "cuts.json");
    const outputPath = join(input.workspace, "processed.mp4");

    await writeFile(
        cutsPath,
        JSON.stringify(enabled.map(({ start, end }) => ({ start, end })))
    );

    const { stuttersRemoved, outputDuration } = await runPythonProcessor(
        ctx.job.data.videoId,
        ["render", input.filePath, outputPath, cutsPath],
        ctx.reporter,
        ranges
    );

    const outputStats = await stat(outputPath);

    if (outputStats.size === 0) {
        throw new Error("Python processor produced an empty output file");
    }

    console.log("Uploading processed video...");

    await ctx.reporter.report(
        ranges.uploadStart,
        "uploading",
        "Uploading processed video"
    );

    const upload = await uploadProcessedVideo({
        filePath: outputPath,
        videoId,
        userId,
        onProgress: (fraction) => {
            const percent = Math.floor(fraction * 100);

            void ctx.reporter.report(
                lerp(ranges.uploadStart, ranges.uploadEnd, percent),
                "uploading",
                `Uploading processed video (${percent}%)`
            );
        },
    });

    console.log("Processed video uploaded:", upload.processedStorageKey);

    // Upload progress reports are fire-and-forget; let them land before
    // the final state so none of them can overwrite it.
    await ctx.reporter.flush();

    const completed = await prisma.video.updateMany({
        where: { id: videoId, userId, storageKey },
        data: {
            status: "COMPLETED",
            processedStorageKey: upload.processedStorageKey,
            processingProgress: 100,
            stuttersRemoved,
            processedDuration: outputDuration ?? null,
        },
    });

    if (completed.count === 0) {
        // Deleted while rendering: don't leave the new file behind.
        await deleteStoredObject(upload.processedStorageKey).catch((error) =>
            console.error("Failed to delete orphaned processed video:", error)
        );
        throw new VideoDeletedError();
    }

    // The WebSocket server attaches a playback URL to this event.
    await ctx.reporter.report(100, "done", "Done!", {
        status: "COMPLETED",
        skipDb: true,
        result: {
            stuttersRemoved,
            duration: duration ?? undefined,
            processedDuration: outputDuration,
        },
    });

    return { processedStorageKey: upload.processedStorageKey, stuttersRemoved };
}

/** Transcribe and detect cuts; then wait for review, or render straight away. */
async function processVideo(ctx: JobContext) {
    const { videoId, storageKey, userId } = ctx.job.data;

    const updated = await prisma.video.updateMany({
        where: { id: videoId, userId, storageKey },
        data: {
            status: "PROCESSING",
            processingProgress: PROCESS_RANGES.downloadStart,
        },
    });

    if (updated.count === 0) {
        throw new Error("Video record not found or ownership mismatch");
    }

    const download = await downloadForJob(ctx, PROCESS_RANGES);
    const analysisPath = join(download.workspace, "analysis.json");

    await runPythonProcessor(
        ctx.job.data.videoId,
        ["analyze", download.filePath, analysisPath],
        ctx.reporter,
        PROCESS_RANGES
    );

    const analysis = JSON.parse(await readFile(analysisPath, "utf8")) as {
        duration?: unknown;
        words?: unknown;
        cuts?: unknown;
    };

    const duration =
        typeof analysis.duration === "number" ? analysis.duration : null;
    const words = parseTranscript(analysis.words);
    const cuts = parseCuts(analysis.cuts);

    const video = await prisma.video.update({
        where: { id: videoId },
        data: {
            transcript: words,
            cuts,
            duration,
            cutsDetected: cuts.length,
        },
        select: { reviewCuts: true },
    });

    console.log(`Analysis complete: ${words.length} words, ${cuts.length} cuts`);

    if (video.reviewCuts && cuts.length > 0) {
        await ctx.reporter.flush();

        await prisma.video.updateMany({
            where: { id: videoId, userId, storageKey },
            data: { status: "REVIEW", processingProgress: 100 },
        });

        await ctx.reporter.report(
            100,
            "review",
            `Ready for review: ${cuts.length} cut${cuts.length === 1 ? "" : "s"} found`,
            {
                status: "REVIEW",
                skipDb: true,
                result: { cutsDetected: cuts.length },
            }
        );

        return { success: true, videoId, review: true, cutsDetected: cuts.length };
    }

    const rendered = await renderAndPublish(
        ctx,
        download,
        cuts,
        duration,
        PROCESS_RANGES
    );

    return { success: true, videoId, ...rendered };
}

/** Render again with the cuts the user chose during review. */
async function renderVideo(ctx: JobContext) {
    const { videoId, storageKey, userId } = ctx.job.data;

    const updated = await prisma.video.updateMany({
        where: {
            id: videoId,
            userId,
            storageKey,
            // PROCESSING too, for BullMQ retries of this job.
            status: { in: ["PENDING", "PROCESSING"] },
        },
        data: {
            status: "PROCESSING",
            processingProgress: RENDER_RANGES.downloadStart,
        },
    });

    if (updated.count === 0) {
        throw new Error("Video not found or not waiting to be rendered");
    }

    const video = await prisma.video.findUniqueOrThrow({
        where: { id: videoId },
        select: { cuts: true, duration: true },
    });

    const cuts = parseCuts(video.cuts);
    const download = await downloadForJob(ctx, RENDER_RANGES);

    const rendered = await renderAndPublish(
        ctx,
        download,
        cuts,
        video.duration,
        RENDER_RANGES
    );

    return { success: true, videoId, ...rendered };
}

const handlers: Record<string, (ctx: JobContext) => Promise<unknown>> = {
    [PROCESS_VIDEO_JOB]: processVideo,
    [RENDER_VIDEO_JOB]: renderVideo,
};

const videoWorker = new Worker<VideoJobData>(
    VIDEO_QUEUE_NAME,
    async (job: Job<VideoJobData>) => {
        const { videoId, storageKey, userId } = job.data;
        const handler = handlers[job.name];
        const reporter = new ProgressReporter(job, videoId, userId);
        const attempts = job.opts.attempts ?? 1;
        const attempt = job.attemptsMade + 1;

        console.log("======================================");
        console.log(`Job ${job.id}: ${job.name}`);
        console.log("Video ID:", videoId);
        console.log(`Attempt ${attempt} of ${attempts}`);
        console.log("======================================");

        if (!handler) {
            throw new Error(`Unknown job type: ${job.name}`);
        }

        const workspaces: string[] = [];

        try {
            return await handler({
                job,
                reporter,
                attempt,
                attempts,
                useWorkspace: (path) => workspaces.push(path),
            });
        } catch (error) {
            // Any failure after the video was deleted (missing row, missing
            // S3 object, killed processor) just ends the job quietly.
            const deleted =
                error instanceof VideoDeletedError ||
                !(await videoExists(videoId).catch(() => true));

            if (deleted) {
                reporter.stop();
                await reporter.flush();
                await clearVideoProgress(videoId).catch(() => undefined);
                console.log("Video was deleted; job stopped without retrying.");

                throw error instanceof VideoDeletedError
                    ? error
                    : new VideoDeletedError();
            }

            const isFinalAttempt = attempt >= attempts;

            console.error("Video job failed:", error);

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
            for (const workspace of workspaces) {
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
