import { Server, type Socket } from "socket.io";
import type { Server as HttpServer } from "node:http";
import jwt from "jsonwebtoken";
import { Redis } from "ioredis";
import prisma from "../config/prisma.js";
import { createPlaybackUrl } from "../services/playback.service.js";
import { getLastVideoProgress } from "../services/progress-publisher.js";
import {
    isVideoProgressEvent,
    VIDEO_PROGRESS_CHANNEL_PATTERN,
    type VideoProcessingStatus,
    type VideoProgressEvent,
    type VideoStep,
} from "../types/progress.js";

interface JwtPayload {
    id: string;
    email: string;
}

/** What the browser receives: the internal userId is stripped. */
type ClientVideoProgressEvent = Omit<VideoProgressEvent, "userId">;

interface VideoSnapshot {
    id: string;
    fileName: string;
    size: number;
    createdAt: Date;
    status: VideoProcessingStatus;
    processingProgress: number;
    step: VideoStep | null;
    message?: string;
    playbackUrl?: string;
    reviewCuts: boolean;
    duration: number | null;
    processedDuration: number | null;
    cutsDetected: number | null;
    stuttersRemoved: number | null;
}

interface SubscribeResponse {
    success: boolean;
    message?: string;
    video?: VideoSnapshot;
}

/** Every socket a user opens joins this room, so all their tabs see all their videos. */
const userRoom = (userId: string) => `user:${userId}`;

/** Joined explicitly via `video:subscribe` for a single video. */
const videoRoom = (userId: string, videoId: string) =>
    `video:${userId}:${videoId}`;

const defaultStepForStatus: Record<VideoProcessingStatus, VideoStep | null> = {
    PENDING: "queued",
    PROCESSING: null,
    REVIEW: "review",
    COMPLETED: "done",
    FAILED: "failed",
};

let io: Server | null = null;
let subscriber: Redis | null = null;

function isValidVideoId(videoId: unknown): videoId is string {
    return (
        typeof videoId === "string" &&
        videoId.trim().length > 0 &&
        videoId.length <= 128
    );
}

async function getPlaybackUrlFor(
    videoId: string,
    userId: string
): Promise<string | undefined> {
    const video = await prisma.video.findFirst({
        where: { id: videoId, userId, status: "COMPLETED" },
        select: { processedStorageKey: true },
    });

    if (!video?.processedStorageKey) return undefined;

    return createPlaybackUrl(video.processedStorageKey);
}

async function buildSnapshot(
    videoId: string,
    userId: string
): Promise<VideoSnapshot | null> {
    const video = await prisma.video.findFirst({
        where: { id: videoId, userId },
        select: {
            id: true,
            fileName: true,
            size: true,
            createdAt: true,
            status: true,
            processingProgress: true,
            processedStorageKey: true,
            reviewCuts: true,
            duration: true,
            processedDuration: true,
            cutsDetected: true,
            stuttersRemoved: true,
        },
    });

    if (!video) return null;

    const { processedStorageKey, ...rest } = video;
    const lastEvent = await getLastVideoProgress(videoId).catch(() => null);

    // Only trust the cached step if it describes the same state as the DB.
    const cachedStepMatches =
        lastEvent?.userId === userId && lastEvent.status === video.status;

    const snapshot: VideoSnapshot = {
        ...rest,
        step: cachedStepMatches
            ? lastEvent.step
            : defaultStepForStatus[video.status],
        message: cachedStepMatches ? lastEvent.message : undefined,
    };

    if (video.status === "COMPLETED" && processedStorageKey) {
        snapshot.playbackUrl = await createPlaybackUrl(processedStorageKey);
    }

    return snapshot;
}

function registerSocketHandlers(socket: Socket) {
    const user = socket.data.user as JwtPayload;

    console.log(`WebSocket connected: ${user.id}`);

    void socket.join(userRoom(user.id));

    socket.on(
        "video:subscribe",
        async (
            videoId: unknown,
            callback?: (response: SubscribeResponse) => void
        ) => {
            const reply = typeof callback === "function" ? callback : () => {};

            try {
                if (!isValidVideoId(videoId)) {
                    return reply({ success: false, message: "Invalid video ID" });
                }

                // Verify ownership before joining the room.
                const owned = await prisma.video.findFirst({
                    where: { id: videoId, userId: user.id },
                    select: { id: true },
                });

                if (!owned) {
                    return reply({ success: false, message: "Video not found" });
                }

                // Join first, then read the state, so no event published in
                // between can be missed.
                const room = videoRoom(user.id, videoId);
                await socket.join(room);

                const video = await buildSnapshot(videoId, user.id);

                if (!video) {
                    await socket.leave(room);
                    return reply({ success: false, message: "Video not found" });
                }

                reply({ success: true, video });
            } catch (error) {
                console.error("Video subscription failed:", error);
                reply({ success: false, message: "Subscription failed" });
            }
        }
    );

    socket.on("video:unsubscribe", async (videoId: unknown) => {
        if (!isValidVideoId(videoId)) return;

        await socket.leave(videoRoom(user.id, videoId));
    });

    socket.on("disconnect", () => {
        console.log(`WebSocket disconnected: ${user.id}`);
    });
}

async function forwardProgressEvent(event: VideoProgressEvent) {
    if (!io) return;

    const { userId, ...clientEvent } = event;
    const payload: ClientVideoProgressEvent = clientEvent;

    if (event.status === "COMPLETED") {
        try {
            const playbackUrl = await getPlaybackUrlFor(event.videoId, userId);

            if (playbackUrl) {
                payload.result = { ...payload.result, playbackUrl };
            }
        } catch (error) {
            // The client falls back to the REST playback endpoint.
            console.error("Failed to create playback URL for event:", error);
        }
    }

    // Socket.IO de-duplicates sockets that are in both rooms.
    io.to([userRoom(userId), videoRoom(userId, event.videoId)]).emit(
        "video:progress",
        payload
    );
}

export function initializeWebSocket(httpServer: HttpServer) {
    const jwtSecret = process.env.JWT_SECRET;

    if (!jwtSecret) {
        throw new Error("JWT_SECRET is not configured");
    }

    io = new Server(httpServer, {
        cors: {
            origin: process.env.FRONTEND_URL || "http://localhost:5173",
            methods: ["GET", "POST"],
            credentials: true,
        },
    });

    // Authenticate every incoming socket connection.
    io.use((socket, next) => {
        try {
            const token = socket.handshake.auth.token;

            if (typeof token !== "string" || !token) {
                return next(new Error("Authentication required"));
            }

            const decoded = jwt.verify(token, jwtSecret) as JwtPayload;

            if (!decoded.id || !decoded.email) {
                return next(new Error("Invalid token payload"));
            }

            socket.data.user = decoded;
            next();
        } catch {
            next(new Error("Invalid or expired token"));
        }
    });

    io.on("connection", registerSocketHandlers);

    // Dedicated Redis connection for Pub/Sub.
    // A connection in subscriber mode cannot run normal commands, so never
    // reuse the BullMQ or publisher connection here.
    subscriber = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379");

    subscriber.on("error", (error) => {
        console.error("Redis subscriber error:", error.message);
    });

    subscriber.psubscribe(VIDEO_PROGRESS_CHANNEL_PATTERN, (error) => {
        if (error) {
            console.error("Redis subscription failed:", error);
        } else {
            console.log(`Subscribed to ${VIDEO_PROGRESS_CHANNEL_PATTERN}`);
        }
    });

    subscriber.on("pmessage", (_pattern, channel, message) => {
        let event: unknown;

        try {
            event = JSON.parse(message);
        } catch {
            console.error(`Invalid JSON on ${channel}`);
            return;
        }

        if (
            !isVideoProgressEvent(event) ||
            channel !== `video:${event.videoId}`
        ) {
            console.error(`Invalid video progress event on ${channel}:`, event);
            return;
        }

        void forwardProgressEvent(event);
    });

    return io;
}

export function getWebSocketServer() {
    if (!io) {
        throw new Error("WebSocket server has not been initialized");
    }

    return io;
}
