import { api } from "./axios";
import type { VideoStep } from "@/lib/video-progress";

export type VideoStatus =
  | "PENDING"
  | "PROCESSING"
  | "REVIEW"
  | "COMPLETED"
  | "FAILED";

export type Video = {
  id: string;
  fileName: string;
  contentType?: string;
  size: number;
  status: VideoStatus;
  processingProgress: number;
  processedStorageKey?: string | null;
  createdAt: string;
  reviewCuts?: boolean;
  /** Seconds. */
  duration?: number | null;
  processedDuration?: number | null;
  cutsDetected?: number | null;
  stuttersRemoved?: number | null;
  // Live-only fields, filled from WebSocket events and snapshots.
  step?: VideoStep | null;
  message?: string;
  playbackUrl?: string;
};

export type TranscriptWord = {
  text: string;
  start: number;
  end: number;
};

export type CutKind = "repetition" | "filler" | "fragment" | "prolongation";

export type VideoCut = {
  id: string;
  kind: CutKind;
  text: string;
  start: number;
  end: number;
  firstWord: number | null;
  lastWord: number | null;
  enabled: boolean;
};

export type VideoAnalysis = {
  duration: number | null;
  processedDuration: number | null;
  stuttersRemoved: number | null;
  words: TranscriptWord[];
  cuts: VideoCut[];
  originalUrl: string;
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
  const response = await api.get<{ playbackUrl: string; originalUrl: string }>(
    `/videos/${videoId}/playback`
  );

  return response.data.playbackUrl;
}

export async function getVideoAnalysis(videoId: string): Promise<VideoAnalysis> {
  const response = await api.get<VideoAnalysis>(`/videos/${videoId}/analysis`);
  return response.data;
}

/** Render the video applying only `cutIds`; every other cut is kept. */
export async function renderVideo(
  videoId: string,
  cutIds: string[]
): Promise<void> {
  await api.post(`/videos/${videoId}/render`, { cutIds });
}

export async function deleteVideo(videoId: string): Promise<void> {
  await api.delete(`/videos/${videoId}`);
}
