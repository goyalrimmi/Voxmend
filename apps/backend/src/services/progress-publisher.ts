import "dotenv/config";
import { Redis } from "ioredis";
import {
    isVideoProgressEvent,
    lastVideoProgressKey,
    videoProgressChannel,
    type VideoProgressEvent,
} from "../types/progress.js";

export type { VideoProgressEvent } from "../types/progress.js";

const LAST_EVENT_TTL_SECONDS = 60 * 60 * 24;

const publisher = new Redis(
    process.env.REDIS_URL || "redis://127.0.0.1:6379"
);

publisher.on("error", (error) => {
    console.error("Progress publisher Redis error:", error.message);
});

/**
 * Publish a progress event on `video:<id>` and remember it as the latest
 * state so late subscribers can get the current step immediately.
 */
export async function publishVideoProgress(
    event: Omit<VideoProgressEvent, "timestamp">
): Promise<void> {
    const payload = JSON.stringify({
        ...event,
        timestamp: new Date().toISOString(),
    } satisfies VideoProgressEvent);

    await publisher
        .multi()
        .set(
            lastVideoProgressKey(event.videoId),
            payload,
            "EX",
            LAST_EVENT_TTL_SECONDS
        )
        .publish(videoProgressChannel(event.videoId), payload)
        .exec();
}

export async function getLastVideoProgress(
    videoId: string
): Promise<VideoProgressEvent | null> {
    const raw = await publisher.get(lastVideoProgressKey(videoId));

    if (!raw) return null;

    try {
        const parsed: unknown = JSON.parse(raw);
        return isVideoProgressEvent(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/** Forget the cached latest event, e.g. after the video was deleted. */
export async function clearVideoProgress(videoId: string): Promise<void> {
    await publisher.del(lastVideoProgressKey(videoId));
}

export async function closeProgressPublisher(): Promise<void> {
    await publisher.quit();
}
