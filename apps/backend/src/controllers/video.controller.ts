import { Request, Response } from "express";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import prisma from "../config/prisma.js";
import { s3Client } from "../config/s3.js";
import { videoQueue } from "../queues/video.queue.js";
import { createPlaybackUrl } from "../services/playback.service.js";
import { publishVideoProgress } from "../services/progress-publisher.js";

const videoSelect = {
  id: true,
  fileName: true,
  contentType: true,
  size: true,
  status: true,
  processingProgress: true,
  processedStorageKey: true,
  createdAt: true,
} as const;

const bucketName = process.env.S3_BUCKET_NAME;

export async function registerVideo(req: Request, res: Response) {
  try {
    const { fileName, storageKey, contentType, size } = req.body;
    const userId = req.user?.id;

    if (
      typeof fileName !== "string" ||
      typeof storageKey !== "string" ||
      typeof contentType !== "string" ||
      typeof size !== "number" ||
      !fileName.trim() ||
      !storageKey.startsWith("videos/") ||
      !contentType.startsWith("video/") ||
      !Number.isSafeInteger(size) ||
      size <= 0
    ) {
      return res.status(400).json({
        message: "Invalid video registration data",
      });
    }

    if (!userId || !storageKey.startsWith(`videos/${userId}/`)) {
      return res.status(403).json({
        message: "You are not authorized to register this video",
      });
    }

    if (!bucketName) {
      return res.status(500).json({
        message: "S3 bucket configuration is missing",
      });
    }

    const object = await s3Client.send(
      new HeadObjectCommand({
        Bucket: bucketName,
        Key: storageKey,
      })
    );

    if (
      object.ContentType !== contentType ||
      object.ContentLength !== size
    ) {
      return res.status(400).json({
        message: "Uploaded video metadata doesn't match",
      });
    }

    const video = await prisma.video.create({
      data: {
        fileName,
        storageKey,
        contentType,
        size,
        userId,
      },
    });

    const job = await videoQueue.add("process-video", {
      videoId: video.id,
      storageKey: video.storageKey,
      userId: video.userId,
    });

    // Let any open dashboard learn about the new video immediately.
    try {
      await publishVideoProgress({
        videoId: video.id,
        userId: video.userId,
        progress: 0,
        status: "PENDING",
        step: "queued",
        message: "Waiting in queue",
      });
    } catch (error) {
      console.error("Failed to publish queued event:", error);
    }

    return res.status(201).json({
      success: true,
      message: "Video registered and processing job queued",
      video,
      jobId: job.id,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "NotFound") {
      return res.status(404).json({
        message: "Uploaded video not found in storage",
      });
    }

    console.error("Failed to register video:", error);

    return res.status(500).json({
      message: "Failed to register video",
    });
  }
}

export async function getUserVideos(req: Request, res: Response) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    const videos = await prisma.video.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: videoSelect,
    });

    return res.status(200).json({ videos });
  } catch (error) {
    console.error("Failed to fetch videos:", error);

    return res.status(500).json({
      message: "Failed to fetch videos",
    });
  }
}

export async function getVideo(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const videoId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const video = await prisma.video.findFirst({
      where: { id: videoId, userId },
      select: videoSelect,
    });

    if (!video) {
      return res.status(404).json({ message: "Video not found" });
    }

    return res.status(200).json({ video });
  } catch (error) {
    console.error("Failed to fetch video:", error);

    return res.status(500).json({ message: "Failed to fetch video" });
  }
}

export async function getVideoPlaybackUrl(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const videoId = Array.isArray(req.params.id)
    ? req.params.id[0]
    : req.params.id;

    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    const video = await prisma.video.findFirst({
      where: {
        id: videoId,
        userId,
        status: "COMPLETED",
      },
      select: {
        processedStorageKey: true,
      },
    });

    if (!video?.processedStorageKey) {
      return res.status(404).json({
        message: "Processed video is not available",
      });
    }

    const playbackUrl = await createPlaybackUrl(video.processedStorageKey);

    return res.status(200).json({ playbackUrl });
  } catch (error) {
    console.error("Failed to generate playback URL:", error);

    return res.status(500).json({
      message: "Failed to generate playback URL",
    });
  }
}
