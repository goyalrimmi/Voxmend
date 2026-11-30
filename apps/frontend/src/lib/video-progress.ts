import type { Video, VideoStatus } from "@/api/video.api";

/** Mirrors apps/backend/src/types/progress.ts */
export type VideoStep =
    | "queued"
    | "downloading_video"
    | "extracting_audio"
    | "transcribing"
    | "review"
    | "removing_stutters"
    | "uploading"
    | "done"
    | "retrying"
    | "failed";

export type VideoProgressEvent = {
    videoId: string;
    progress: number;
    status: VideoStatus;
    step: VideoStep;
    message?: string;
    result?: {
        stuttersRemoved?: number;
        cutsDetected?: number;
        duration?: number;
        processedDuration?: number;
        playbackUrl?: string;
    };
    timestamp: string;
};

export type VideoSnapshot = {
    id: string;
    fileName: string;
    size: number;
    createdAt: string;
    status: VideoStatus;
    processingProgress: number;
    step: VideoStep | null;
    message?: string;
    playbackUrl?: string;
    reviewCuts: boolean;
    duration: number | null;
    processedDuration: number | null;
    cutsDetected: number | null;
    stuttersRemoved: number | null;
};

export type SubscribeResponse = {
    success: boolean;
    message?: string;
    video?: VideoSnapshot;
};

/** The steps shown in the status timeline, in pipeline order. */
export const PIPELINE_STEPS = [
    "queued",
    "downloading_video",
    "extracting_audio",
    "transcribing",
    "review",
    "removing_stutters",
    "uploading",
    "done",
] as const satisfies readonly VideoStep[];

type RenderStep = (typeof RENDER_STEPS)[number];

/** Timeline position for a render job, inferring from progress if needed. */
export function renderStepFor(
    video: Pick<Video, "status" | "step" | "processingProgress">
): RenderStep {
    if (video.status === "COMPLETED") return "done";

    const step = video.step;

    if (step && (RENDER_STEPS as readonly VideoStep[]).includes(step)) {
        return step as RenderStep;
    }

    const progress = video.processingProgress;

    if (video.status === "PENDING" || progress < 5) return "queued";
    if (progress < 20) return "downloading_video";
    if (progress < 94) return "removing_stutters";
    return "uploading";
}

/** Timeline for re-rendering an already analyzed video. */
export const RENDER_STEPS = [
    "queued",
    "downloading_video",
    "removing_stutters",
    "uploading",
    "done",
] as const satisfies readonly VideoStep[];

export const STEP_LABELS: Record<VideoStep, string> = {
    queued: "Waiting in queue",
    downloading_video: "Downloading video",
    extracting_audio: "Extracting audio",
    transcribing: "Transcribing speech",
    review: "Review cuts",
    removing_stutters: "Removing stutters",
    uploading: "Uploading result",
    done: "Done!",
    retrying: "Retrying",
    failed: "Processing failed",
};

type PipelineStep = (typeof PIPELINE_STEPS)[number];

/**
 * The timeline position of a video. Uses its step when that is a pipeline
 * step, otherwise (retrying, failed, unknown) infers it from progress using
 * the same ranges as the worker.
 */
export function pipelineStepFor(
    video: Pick<Video, "status" | "step" | "processingProgress">
): PipelineStep {
    if (video.status === "COMPLETED") return "done";
    if (video.status === "REVIEW") return "review";

    const step = video.step;

    if (step && (PIPELINE_STEPS as readonly VideoStep[]).includes(step)) {
        return step as PipelineStep;
    }

    const progress = video.processingProgress;

    if (video.status === "PENDING" || progress < 5) return "queued";
    if (progress < 18) return "downloading_video";
    if (progress < 25) return "extracting_audio";
    if (progress < 62) return "transcribing";
    if (progress < 94) return "removing_stutters";
    return "uploading";
}

export function stepLabel(video: Pick<Video, "status" | "step">): string {
    if (video.step) return STEP_LABELS[video.step];

    switch (video.status) {
        case "PENDING":
            return STEP_LABELS.queued;
        case "REVIEW":
            return "Ready for review";
        case "COMPLETED":
            return STEP_LABELS.done;
        case "FAILED":
            return STEP_LABELS.failed;
        default:
            return "Processing video";
    }
}

/** States a video rests in until something (the user or a new job) moves it on. */
const isSettled = (status: VideoStatus) =>
    status === "COMPLETED" || status === "FAILED" || status === "REVIEW";

type ProgressUpdate = {
    status: VideoStatus;
    progress: number;
    step?: VideoStep | null;
    message?: string;
    playbackUrl?: string;
    stuttersRemoved?: number | null;
    cutsDetected?: number | null;
    duration?: number | null;
    processedDuration?: number | null;
};

/**
 * Apply a progress update to a video.
 *
 * Live events arrive in order, so they always win (a retry can legitimately
 * lower progress, and a re-render moves a finished video back to PENDING).
 * A subscription snapshot can be older than an event that already arrived,
 * so it never lowers progress or undoes a settled state.
 */
export function applyProgress(
    video: Video,
    update: ProgressUpdate,
    source: "live" | "snapshot"
): Video {
    const extras = {
        // A new render invalidates the old playback URL.
        playbackUrl:
            update.status === "COMPLETED" || update.status === video.status
                ? (update.playbackUrl ?? video.playbackUrl)
                : undefined,
        stuttersRemoved: update.stuttersRemoved ?? video.stuttersRemoved,
        cutsDetected: update.cutsDetected ?? video.cutsDetected,
        duration: update.duration ?? video.duration,
        processedDuration: update.processedDuration ?? video.processedDuration,
    };

    if (source === "snapshot") {
        const stale =
            (isSettled(video.status) && !isSettled(update.status)) ||
            (update.status === video.status &&
                update.progress < video.processingProgress);

        if (stale) {
            return { ...video, ...extras, playbackUrl: video.playbackUrl ?? update.playbackUrl };
        }
    }

    return {
        ...video,
        status: update.status,
        processingProgress: update.progress,
        // A status change without a step (e.g. from a REST refresh) makes the
        // old step stale, so clear it and let the label come from the status.
        step:
            update.step !== undefined
                ? update.step
                : update.status !== video.status
                  ? null
                  : video.step,
        message:
            update.message !== undefined
                ? update.message
                : update.status !== video.status
                  ? undefined
                  : video.message,
        ...extras,
    };
}

export function eventToUpdate(event: VideoProgressEvent): ProgressUpdate {
    return {
        status: event.status,
        progress: event.progress,
        step: event.step,
        message: event.message,
        playbackUrl: event.result?.playbackUrl,
        stuttersRemoved: event.result?.stuttersRemoved,
        cutsDetected: event.result?.cutsDetected,
        duration: event.result?.duration,
        processedDuration: event.result?.processedDuration,
    };
}

export function snapshotToUpdate(snapshot: VideoSnapshot): ProgressUpdate {
    return {
        status: snapshot.status,
        progress: snapshot.processingProgress,
        step: snapshot.step,
        message: snapshot.message,
        playbackUrl: snapshot.playbackUrl,
        stuttersRemoved: snapshot.stuttersRemoved,
        cutsDetected: snapshot.cutsDetected,
        duration: snapshot.duration,
        processedDuration: snapshot.processedDuration,
    };
}

export function formatSize(bytes: number): string {
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const STATUS_STYLES: Record<VideoStatus, string> = {
    PENDING:
        "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300",
    PROCESSING: "bg-primary/10 text-primary ring-primary/25",
    REVIEW: "bg-sky-500/10 text-sky-700 ring-sky-500/25 dark:text-sky-300",
    COMPLETED:
        "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
    FAILED: "bg-red-500/10 text-red-700 ring-red-500/25 dark:text-red-300",
};

export const STATUS_LABELS: Record<VideoStatus, string> = {
    PENDING: "Queued",
    PROCESSING: "Processing",
    REVIEW: "Needs review",
    COMPLETED: "Completed",
    FAILED: "Failed",
};

export const isInProgress = (status: VideoStatus) =>
    status === "PENDING" || status === "PROCESSING";
