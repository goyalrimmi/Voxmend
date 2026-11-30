export const VIDEO_STATUSES = [
    "PENDING",
    "PROCESSING",
    /** Analysis finished; waiting for the user to choose which cuts to apply. */
    "REVIEW",
    "COMPLETED",
    "FAILED",
] as const;

export type VideoProcessingStatus = (typeof VIDEO_STATUSES)[number];

/**
 * Pipeline steps, in the order a video moves through them.
 * `retrying` and `failed` are out-of-band states.
 */
export const VIDEO_STEPS = [
    "queued",
    "downloading_video",
    "extracting_audio",
    "transcribing",
    "review",
    "removing_stutters",
    "uploading",
    "done",
    "retrying",
    "failed",
] as const;

export type VideoStep = (typeof VIDEO_STEPS)[number];

export interface VideoProgressResult {
    stuttersRemoved?: number;
    /** Number of cuts found by analysis (sent with the REVIEW event). */
    cutsDetected?: number;
    /** Seconds; sent with the COMPLETED event. */
    duration?: number;
    processedDuration?: number;
    /** Attached by the WebSocket server for COMPLETED events, never by the worker. */
    playbackUrl?: string;
}

/** Payload published on Redis and forwarded to the browser. */
export interface VideoProgressEvent {
    videoId: string;
    userId: string;
    progress: number;
    status: VideoProcessingStatus;
    step: VideoStep;
    message?: string;
    result?: VideoProgressResult;
    timestamp: string;
}

/** One Redis Pub/Sub channel per video: `video:<id>`. */
export const videoProgressChannel = (videoId: string) => `video:${videoId}`;
export const VIDEO_PROGRESS_CHANNEL_PATTERN = "video:*";

/** Redis key holding the most recent event, used for subscription snapshots. */
export const lastVideoProgressKey = (videoId: string) =>
    `video-progress:last:${videoId}`;

export function isVideoProgressEvent(value: unknown): value is VideoProgressEvent {
    if (!value || typeof value !== "object") return false;

    const event = value as Record<string, unknown>;

    return (
        typeof event.videoId === "string" &&
        event.videoId.length > 0 &&
        typeof event.userId === "string" &&
        event.userId.length > 0 &&
        typeof event.progress === "number" &&
        Number.isFinite(event.progress) &&
        event.progress >= 0 &&
        event.progress <= 100 &&
        VIDEO_STATUSES.includes(event.status as VideoProcessingStatus) &&
        VIDEO_STEPS.includes(event.step as VideoStep)
    );
}
