import { Queue } from "bullmq";
import redisConnection from "../utils/redis.js";

export const VIDEO_QUEUE_NAME = "video_processing_queue";

/** Download, transcribe and detect cuts (and render right away unless the user reviews first). */
export const PROCESS_VIDEO_JOB = "process-video";

/** Render the video with the cuts the user kept. */
export const RENDER_VIDEO_JOB = "render-video";

export interface VideoJobData {
    videoId: string;
    storageKey: string;
    userId: string;
}

export const videoQueue = new Queue(VIDEO_QUEUE_NAME, {
    connection: redisConnection,
    defaultJobOptions: {
        attempts: 3,
        backoff: {
            type: "exponential",
            delay: 1000,
        },
        removeOnComplete: 100,
        removeOnFail: 500,
    },
});
