import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
    ArrowLeft,
    Check,
    CircleAlert,
    LoaderCircle,
    WifiOff,
    X,
} from "lucide-react";
import { getVideo, getVideoPlaybackUrl, type Video } from "@/api/video.api";
import { useVideoSocket } from "@/hooks/useVideoSocket";
import {
    PIPELINE_STEPS,
    STATUS_STYLES,
    STEP_LABELS,
    applyProgress,
    eventToUpdate,
    formatSize,
    pipelineStepFor,
    snapshotToUpdate,
    stepLabel,
    type VideoProgressEvent,
    type VideoSnapshot,
} from "@/lib/video-progress";

export default function VideoStatusPage() {
    const { id: videoId = "" } = useParams();

    const [video, setVideo] = useState<Video | null>(null);
    const [notFound, setNotFound] = useState(false);
    const [loadError, setLoadError] = useState("");
    const playbackRequestedRef = useRef(false);

    const mergeSnapshot = useCallback((snapshot: VideoSnapshot) => {
        setVideo((current) =>
            current
                ? applyProgress(current, snapshotToUpdate(snapshot), "snapshot")
                : {
                      id: snapshot.id,
                      fileName: snapshot.fileName,
                      size: snapshot.size,
                      createdAt: snapshot.createdAt,
                      status: snapshot.status,
                      processingProgress: snapshot.processingProgress,
                      step: snapshot.step,
                      message: snapshot.message,
                      playbackUrl: snapshot.playbackUrl,
                  }
        );
    }, []);

    const { connectionState, subscribe, unsubscribe } = useVideoSocket({
        // Re-subscribe on every (re)connect: rooms don't survive a reconnect,
        // and the snapshot fills in anything missed while offline.
        onConnect: () => {
            void subscribe(videoId).then((response) => {
                if (response.success && response.video) {
                    mergeSnapshot(response.video);
                } else if (response.message === "Video not found") {
                    setNotFound(true);
                } else {
                    console.error("Video subscription failed:", response.message);
                }
            });
        },
        onProgress: (event: VideoProgressEvent) => {
            if (event.videoId !== videoId) return;

            setVideo((current) =>
                current
                    ? applyProgress(current, eventToUpdate(event), "live")
                    : current
            );
        },
    });

    // Initial load over REST (gives a proper 404 and handles expired sessions).
    useEffect(() => {
        let cancelled = false;

        getVideo(videoId)
            .then((loaded) => {
                if (cancelled) return;

                setVideo((current) =>
                    current
                        ? applyProgress(
                              current,
                              {
                                  status: loaded.status,
                                  progress: loaded.processingProgress,
                              },
                              "snapshot"
                          )
                        : loaded
                );
            })
            .catch((err: unknown) => {
                if (cancelled) return;

                const status = (err as { response?: { status?: number } })
                    .response?.status;

                if (status === 404) {
                    setNotFound(true);
                } else {
                    setLoadError("Could not load this video.");
                }
            });

        return () => {
            cancelled = true;
        };
    }, [videoId]);

    useEffect(() => {
        return () => unsubscribe(videoId);
    }, [unsubscribe, videoId]);

    // The COMPLETED event normally carries the playback URL. Fall back to the
    // REST endpoint if it didn't.
    const needsPlaybackUrl =
        video?.status === "COMPLETED" && !video.playbackUrl;

    useEffect(() => {
        if (!needsPlaybackUrl || playbackRequestedRef.current) return;

        playbackRequestedRef.current = true;

        getVideoPlaybackUrl(videoId)
            .then((playbackUrl) =>
                setVideo((current) =>
                    current ? { ...current, playbackUrl } : current
                )
            )
            .catch((err) => {
                console.error("Could not get playback URL:", err);
                playbackRequestedRef.current = false;
            });
    }, [needsPlaybackUrl, videoId]);

    return (
        <div className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 sm:p-8">
            <div className="mx-auto max-w-3xl">
                <div className="mb-6 flex items-center justify-between gap-4">
                    <Link
                        to="/dashboard"
                        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
                    >
                        <ArrowLeft className="h-4 w-4" />
                        Back to dashboard
                    </Link>

                    <ConnectionBadge state={connectionState} />
                </div>

                {notFound ? (
                    <Notice
                        title="Video not found"
                        body="This video doesn't exist or doesn't belong to your account."
                    />
                ) : loadError && !video ? (
                    <Notice title="Something went wrong" body={loadError} />
                ) : !video ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
                        <LoaderCircle className="mx-auto mb-3 h-6 w-6 animate-spin text-indigo-600" />
                        Loading video status...
                    </div>
                ) : (
                    <StatusCard video={video} />
                )}
            </div>
        </div>
    );
}

function StatusCard({ video }: { video: Video }) {
    const failed = video.status === "FAILED";
    const completed = video.status === "COMPLETED";
    const currentStep = pipelineStepFor(video);
    const currentIndex = PIPELINE_STEPS.indexOf(currentStep);

    return (
        <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                <div className="min-w-0">
                    <p className="text-sm font-medium text-indigo-600">
                        Processing status
                    </p>
                    <h1 className="mt-1 break-all text-2xl font-bold">
                        {video.fileName}
                    </h1>
                    <p className="mt-1 text-xs text-slate-500">
                        {formatSize(video.size)} ·{" "}
                        {new Date(video.createdAt).toLocaleString()}
                    </p>
                </div>

                <span
                    className={`w-fit shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLES[video.status]}`}
                >
                    {video.status}
                </span>
            </header>

            <section className="mt-8" aria-live="polite">
                <div className="mb-2 flex items-end justify-between gap-4">
                    <div className="min-w-0">
                        <p className="font-semibold">{stepLabel(video)}</p>
                        {video.message && !completed && (
                            <p className="mt-0.5 truncate text-sm text-slate-500">
                                {video.message}
                            </p>
                        )}
                    </div>
                    <span className="text-3xl font-bold tabular-nums">
                        {video.processingProgress}%
                    </span>
                </div>

                <div
                    className="h-3 overflow-hidden rounded-full bg-slate-100"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={video.processingProgress}
                >
                    <div
                        className={`h-full rounded-full transition-all duration-500 ease-out ${
                            failed
                                ? "bg-red-500"
                                : completed
                                  ? "bg-green-500"
                                  : "bg-indigo-600"
                        }`}
                        style={{ width: `${video.processingProgress}%` }}
                    />
                </div>
            </section>

            <ol className="mt-8 space-y-3">
                {PIPELINE_STEPS.map((step, index) => {
                    const state =
                        completed || index < currentIndex
                            ? "complete"
                            : index === currentIndex
                              ? failed
                                  ? "failed"
                                  : "active"
                              : "upcoming";

                    return (
                        <li key={step} className="flex items-center gap-3">
                            <StepIcon state={state} />
                            <span
                                className={
                                    state === "upcoming"
                                        ? "text-sm text-slate-400"
                                        : state === "failed"
                                          ? "text-sm font-medium text-red-700"
                                          : state === "active"
                                            ? "text-sm font-semibold text-slate-900"
                                            : "text-sm text-slate-600"
                                }
                            >
                                {STEP_LABELS[step]}
                            </span>
                        </li>
                    );
                })}
            </ol>

            {failed && (
                <div className="mt-8 flex gap-3 rounded-xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
                    <CircleAlert className="h-5 w-5 shrink-0" />
                    <p>
                        {video.message ??
                            "Video processing failed after all retry attempts."}{" "}
                        Please try uploading the video again.
                    </p>
                </div>
            )}

            {completed && (
                <section className="mt-8">
                    <h2 className="text-lg font-semibold">Done!</h2>
                    <p className="mt-1 text-sm text-slate-500">
                        {typeof video.stuttersRemoved === "number"
                            ? `${video.stuttersRemoved} stutter${
                                  video.stuttersRemoved === 1 ? "" : "s"
                              } removed. `
                            : ""}
                        Here's your processed video.
                    </p>

                    {video.playbackUrl ? (
                        <video
                            key={video.playbackUrl}
                            src={video.playbackUrl}
                            controls
                            className="mt-4 w-full rounded-xl bg-black"
                        />
                    ) : (
                        <p className="mt-4 text-sm text-slate-500">
                            Preparing processed video...
                        </p>
                    )}
                </section>
            )}
        </article>
    );
}

type StepState = "complete" | "active" | "failed" | "upcoming";

function StepIcon({ state }: { state: StepState }) {
    const base =
        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full";

    switch (state) {
        case "complete":
            return (
                <span className={`${base} bg-green-500 text-white`}>
                    <Check className="h-3.5 w-3.5" />
                </span>
            );
        case "active":
            return (
                <span className={`${base} bg-indigo-100 text-indigo-600`}>
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                </span>
            );
        case "failed":
            return (
                <span className={`${base} bg-red-500 text-white`}>
                    <X className="h-3.5 w-3.5" />
                </span>
            );
        default:
            return <span className={`${base} border-2 border-slate-200`} />;
    }
}

function ConnectionBadge({
    state,
}: {
    state: ReturnType<typeof useVideoSocket>["connectionState"];
}) {
    if (state === "connected") {
        return (
            <span className="inline-flex items-center gap-2 text-xs font-medium text-green-700">
                <span className="h-2 w-2 rounded-full bg-green-500" />
                Live
            </span>
        );
    }

    return (
        <span className="inline-flex items-center gap-2 text-xs font-medium text-amber-700">
            <WifiOff className="h-3.5 w-3.5" />
            {state === "connecting" ? "Connecting..." : "Reconnecting..."}
        </span>
    );
}

function Notice({ title, body }: { title: string; body: string }) {
    return (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <h1 className="font-semibold">{title}</h1>
            <p className="mt-2 text-sm text-slate-500">{body}</p>
            <Link
                to="/dashboard"
                className="mt-5 inline-block rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
            >
                Go to dashboard
            </Link>
        </div>
    );
}
