import { Request, Response } from "express";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import prisma from "../config/prisma.js";
import { s3Client } from "../config/s3.js";
import {
  PROCESS_VIDEO_JOB,
  RENDER_VIDEO_JOB,
  videoQueue,
  type VideoJobData,
} from "../queues/video.queue.js";
import { createPlaybackUrl } from "../services/playback.service.js";
import {
  clearVideoProgress,
  publishVideoProgress,
} from "../services/progress-publisher.js";
import { parseCuts, parseTranscript } from "../types/cuts.js";

const videoSelect = {
  id: true,
  fileName: true,
  contentType: true,
  size: true,
  status: true,
  processingProgress: true,
  processedStorageKey: true,
  reviewCuts: true,
  duration: true,
  processedDuration: true,
  cutsDetected: true,
  stuttersRemoved: true,
  createdAt: true,
} as const;

/** Statuses from which a video can be (re-)rendered with a new set of cuts. */
const RENDERABLE_STATUSES = ["REVIEW", "COMPLETED", "FAILED"] as const;

const MAX_CUT_IDS = 5000;

function getVideoId(req: Request): string {
  const id = req.params.id;
  return Array.isArray(id) ? id[0] : id;
}

const bucketName = process.env.S3_BUCKET_NAME;

export async function registerVideo(req: Request, res: Response) {
  try {
    const { fileName, storageKey, contentType, size, reviewCuts } = req.body;
    const userId = req.user?.id;

    if (reviewCuts !== undefined && typeof reviewCuts !== "boolean") {
      return res.status(400).json({
        message: "reviewCuts must be a boolean",
      });
    }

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
        reviewCuts: reviewCuts ?? true,
      },
    });

    const job = await videoQueue.add(PROCESS_VIDEO_JOB, {
      videoId: video.id,
      storageKey: video.storageKey,
      userId: video.userId,
    } satisfies VideoJobData);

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
        storageKey: true,
      },
    });

    if (!video?.processedStorageKey) {
      return res.status(404).json({
        message: "Processed video is not available",
      });
    }

    const [playbackUrl, originalUrl] = await Promise.all([
      createPlaybackUrl(video.processedStorageKey),
      createPlaybackUrl(video.storageKey),
    ]);

    return res.status(200).json({ playbackUrl, originalUrl });
  } catch (error) {
    console.error("Failed to generate playback URL:", error);

    return res.status(500).json({
      message: "Failed to generate playback URL",
    });
  }
}

/**
 * Transcript and detected cuts, plus a playback URL for the original video,
 * so the user can review the cuts (and compare before/after).
 */
export async function getVideoAnalysis(req: Request, res: Response) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const video = await prisma.video.findFirst({
      where: { id: getVideoId(req), userId },
      select: {
        storageKey: true,
        duration: true,
        processedDuration: true,
        stuttersRemoved: true,
        transcript: true,
        cuts: true,
      },
    });

    if (!video) {
      return res.status(404).json({ message: "Video not found" });
    }

    if (video.transcript === null || video.cuts === null) {
      return res.status(404).json({
        message: "This video has not been analyzed yet",
      });
    }

    return res.status(200).json({
      duration: video.duration,
      processedDuration: video.processedDuration,
      stuttersRemoved: video.stuttersRemoved,
      words: parseTranscript(video.transcript),
      cuts: parseCuts(video.cuts),
      originalUrl: await createPlaybackUrl(video.storageKey),
    });
  } catch (error) {
    console.error("Failed to fetch video analysis:", error);

    return res.status(500).json({ message: "Failed to fetch video analysis" });
  }
}

/**
 * Render the video with the chosen cuts. `cutIds` lists the cuts to apply;
 * every other detected cut is kept in the video. Works for videos awaiting
 * review, and for completed or failed videos to re-render with new choices.
 */
export async function renderVideo(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const videoId = getVideoId(req);
    const { cutIds } = req.body ?? {};

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (
      !Array.isArray(cutIds) ||
      cutIds.length > MAX_CUT_IDS ||
      !cutIds.every((id) => typeof id === "string")
    ) {
      return res.status(400).json({
        message: "cutIds must be a list of cut IDs",
      });
    }

    const video = await prisma.video.findFirst({
      where: { id: videoId, userId },
      select: { status: true, cuts: true, storageKey: true },
    });

    if (!video) {
      return res.status(404).json({ message: "Video not found" });
    }

    if (video.cuts === null) {
      return res.status(409).json({
        message: "This video has not been analyzed yet",
      });
    }

    const cuts = parseCuts(video.cuts);
    const knownIds = new Set(cuts.map((cut) => cut.id));
    const selected = new Set(cutIds as string[]);

    if ([...selected].some((id) => !knownIds.has(id))) {
      return res.status(400).json({ message: "Unknown cut ID" });
    }

    const updatedCuts = cuts.map((cut) => ({
      ...cut,
      enabled: selected.has(cut.id),
    }));

    // Only move to PENDING from a settled state, so a double click or a
    // render that is already running can't queue a second job.
    const updated = await prisma.video.updateMany({
      where: {
        id: videoId,
        userId,
        status: { in: [...RENDERABLE_STATUSES] },
      },
      data: {
        cuts: updatedCuts,
        status: "PENDING",
        processingProgress: 0,
      },
    });

    if (updated.count === 0) {
      return res.status(409).json({
        message: "This video is already being processed",
      });
    }

    const job = await videoQueue.add(RENDER_VIDEO_JOB, {
      videoId,
      storageKey: video.storageKey,
      userId,
    } satisfies VideoJobData);

    try {
      await publishVideoProgress({
        videoId,
        userId,
        progress: 0,
        status: "PENDING",
        step: "queued",
        message: "Waiting in queue to render",
      });
    } catch (error) {
      console.error("Failed to publish queued event:", error);
    }

    return res.status(202).json({
      success: true,
      jobId: job.id,
      cutsApplied: selected.size,
    });
  } catch (error) {
    console.error("Failed to start render:", error);

    return res.status(500).json({ message: "Failed to start render" });
  }
}

/** Remove jobs for this video that haven't started yet. */
async function removePendingJobs(videoId: string) {
  const jobs = await videoQueue.getJobs([
    "waiting",
    "delayed",
    "prioritized",
  ]);

  await Promise.all(
    jobs
      .filter((job) => job?.data?.videoId === videoId)
      .map((job) =>
        // A job that just started is locked; the worker notices the
        // video is gone and stops on its own.
        job.remove().catch(() => undefined)
      )
  );
}

export async function deleteVideo(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const videoId = getVideoId(req);

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const video = await prisma.video.findFirst({
      where: { id: videoId, userId },
      select: { storageKey: true, processedStorageKey: true },
    });

    if (!video) {
      return res.status(404).json({ message: "Video not found" });
    }

    await removePendingJobs(videoId);

    const deleted = await prisma.video.deleteMany({
      where: { id: videoId, userId },
    });

    if (deleted.count === 0) {
      return res.status(404).json({ message: "Video not found" });
    }

    // The record is gone; storage and cache cleanup is best effort.
    const keys = [video.storageKey, video.processedStorageKey].filter(
      (key): key is string => Boolean(key)
    );

    const results = await Promise.allSettled([
      ...keys.map((Key) =>
        s3Client.send(new DeleteObjectCommand({ Bucket: bucketName, Key }))
      ),
      clearVideoProgress(videoId),
    ]);

    for (const result of results) {
      if (result.status === "rejected") {
        console.error("Video cleanup after delete failed:", result.reason);
      }
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("Delete video error:", error);

    return res.status(500).json({ message: "Failed to delete video" });
  }
}
