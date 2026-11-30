import { api } from "./axios";

export type Video = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  processingProgress: number;
  processedStorageKey: string | null;
  createdAt: string;
};

export async function getVideos(): Promise<Video[]> {
  const response = await api.get<{ videos: Video[] }>("/videos");
  return response.data.videos;
}

export async function getVideoPlaybackUrl(
  videoId: string
): Promise<string> {
  const response = await api.get<{ playbackUrl: string }>(
    `/videos/${videoId}/playback`
  );

  return response.data.playbackUrl;
}
