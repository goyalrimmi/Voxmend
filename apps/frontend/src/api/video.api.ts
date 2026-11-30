import { api } from "./axios";
import type { VideoStep } from "@/lib/video-progress";

export type VideoStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";

export type Video = {
  id: string;
  fileName: string;
  contentType?: string;
  size: number;
  status: VideoStatus;
  processingProgress: number;
  processedStorageKey?: string | null;
  createdAt: string;
  // Live-only fields, filled from WebSocket events and snapshots.
  step?: VideoStep | null;
  message?: string;
  playbackUrl?: string;
  stuttersRemoved?: number;
};

export async function getVideos(): Promise<Video[]> {
  const response = await api.get<{ videos: Video[] }>("/videos");
  return response.data.videos;
}

export async function getVideo(videoId: string): Promise<Video> {
  const response = await api.get<{ video: Video }>(`/videos/${videoId}`);
  return response.data.video;
}

export async function getVideoPlaybackUrl(
  videoId: string
): Promise<string> {
  const response = await api.get<{ playbackUrl: string }>(
    `/videos/${videoId}/playback`
  );

  return response.data.playbackUrl;
}
