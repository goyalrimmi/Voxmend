import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
    ArrowLeft,
    Check,
    CircleAlert,
    ExternalLink,
    FileVideo2,
    LoaderCircle,
    Sparkles,
    Upload,
    X,
} from "lucide-react";
import { getVideo, getVideoPlaybackUrl, type Video } from "@/api/video.api";
import { useVideoSocket } from "@/hooks/useVideoSocket";
import {
    PIPELINE_STEPS,
    STEP_LABELS,
    applyProgress,
    eventToUpdate,
    formatSize,
    isInProgress,
    pipelineStepFor,
    snapshotToUpdate,
    stepLabel,
    type VideoProgressEvent,
    type VideoSnapshot,
} from "@/lib/video-progress";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/video/StatusBadge";
import { ProgressBar } from "@/components/video/ProgressBar";
import { LiveIndicator } from "@/components/video/LiveIndicator";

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
        <>
            <div className="mb-6 flex items-center justify-between gap-4">
                <Link
                    to="/dashboard"
                    className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                    <ArrowLeft className="size-4" />
                    Back to dashboard
                </Link>
                <LiveIndicator state={connectionState} />
            </div>

            {notFound ? (
                <Notice
                    title="Video not found"
                    body="This video doesn't exist or doesn't belong to your account."
                />
            ) : loadError && !video ? (
                <Notice title="Something went wrong" body={loadError} />
            ) : !video ? (
                <LoadingState />
            ) : (
                <StatusView video={video} />
            )}
        </>
    );
}

function StatusView({ video }: { video: Video }) {
    const failed = video.status === "FAILED";
    const completed = video.status === "COMPLETED";
    const active = isInProgress(video.status);

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-6">
                <Card className="p-5 sm:p-6">
                    <div className="flex items-start gap-4">
                        <span className="hidden size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:flex">
                            <FileVideo2 className="size-6" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight sm:text-2xl">
                                    {video.fileName}
                                </h1>
                                <StatusBadge status={video.status} />
                            </div>
                            <p className="mt-1 text-sm text-muted-foreground">
                                {formatSize(video.size)} · Uploaded {formatDateTime(video.createdAt)}
                            </p>
                        </div>
                    </div>

                    {!completed && (
                        <div className="mt-8" aria-live="polite">
                            <div className="mb-3 flex items-end justify-between gap-4">
                                <div className="min-w-0">
                                    <p className="font-medium">{stepLabel(video)}</p>
                                    {video.message && video.message !== stepLabel(video) && (
                                        <p className="mt-0.5 truncate text-sm text-muted-foreground">
                                            {video.message}
                                        </p>
                                    )}
                                </div>
                                <span className="text-3xl font-semibold tracking-tight tabular-nums">
                                    {video.processingProgress}%
                                </span>
                            </div>
                            <ProgressBar
                                value={video.processingProgress}
                                status={video.status}
                                size="lg"
                                label="Processing progress"
                            />
                            {active && (
                                <p className="mt-3 text-xs text-muted-foreground">
                                    Updates arrive live. You can leave this page; processing
                                    continues in the background.
                                </p>
                            )}
                        </div>
                    )}

                    {failed && (
                        <Alert variant="error" className="mt-6">
                            <p className="font-medium">Processing failed</p>
                            <p className="mt-0.5 opacity-90">
                                {video.message ?? "Video processing failed after all retry attempts."}{" "}
                                Please try uploading the video again.
                            </p>
                        </Alert>
                    )}

                    {completed && <CompletedSection video={video} />}
                </Card>

                {(completed || failed) && (
                    <div className="flex flex-wrap gap-2">
                        <Link to="/upload" className={buttonVariants({ size: "xl" })}>
                            <Upload />
                            Upload another video
                        </Link>
                        <Link
                            to="/dashboard"
                            className={buttonVariants({ variant: "outline", size: "xl" })}
                        >
                            Go to dashboard
                        </Link>
                    </div>
                )}
            </div>

            <Card className="h-fit">
                <CardHeader className="pb-2">
                    <CardTitle>Pipeline</CardTitle>
                </CardHeader>
                <CardContent>
                    <StepTimeline video={video} />
                </CardContent>
            </Card>
        </div>
    );
}

function CompletedSection({ video }: { video: Video }) {
    return (
        <section className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                        <Sparkles className="size-4" />
                    </span>
                    <div>
                        <h2 className="font-semibold">Done! Your video is ready</h2>
                        <p className="text-sm text-muted-foreground">
                            {typeof video.stuttersRemoved === "number"
                                ? video.stuttersRemoved === 0
                                    ? "No stutters were found. Your video was already clean."
                                    : `${video.stuttersRemoved} stutter${video.stuttersRemoved === 1 ? "" : "s"} removed.`
                                : "Here's your processed video."}
                        </p>
                    </div>
                </div>
                {video.playbackUrl && (
                    <a
                        href={video.playbackUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={buttonVariants({ variant: "outline" })}
                    >
                        <ExternalLink />
                        Open in new tab
                    </a>
                )}
            </div>

            {video.playbackUrl ? (
                <video
                    key={video.playbackUrl}
                    src={video.playbackUrl}
                    controls
                    playsInline
                    className="mt-5 aspect-video w-full rounded-xl bg-black object-contain"
                />
            ) : (
                <div className="mt-5 flex aspect-video w-full items-center justify-center rounded-xl bg-muted text-sm text-muted-foreground">
                    <LoaderCircle className="mr-2 size-4 animate-spin" />
                    Preparing processed video...
                </div>
            )}
        </section>
    );
}

type StepState = "complete" | "active" | "failed" | "upcoming";

function StepTimeline({ video }: { video: Video }) {
    const failed = video.status === "FAILED";
    const completed = video.status === "COMPLETED";
    const currentIndex = PIPELINE_STEPS.indexOf(pipelineStepFor(video));

    return (
        <ol className="relative">
            {PIPELINE_STEPS.map((step, index) => {
                const state: StepState =
                    completed || index < currentIndex
                        ? "complete"
                        : index === currentIndex
                          ? failed
                              ? "failed"
                              : "active"
                          : "upcoming";
                const last = index === PIPELINE_STEPS.length - 1;

                return (
                    <li key={step} className="relative flex gap-3 pb-5 last:pb-0">
                        {!last && (
                            <span
                                aria-hidden="true"
                                className={cn(
                                    "absolute top-7 bottom-1 left-3 w-px -translate-x-1/2",
                                    state === "complete" ? "bg-emerald-500/50" : "bg-border"
                                )}
                            />
                        )}
                        <StepIcon state={state} />
                        <div className="min-w-0 pt-0.5">
                            <p
                                className={cn(
                                    "text-sm",
                                    state === "upcoming" && "text-muted-foreground",
                                    state === "active" && "font-semibold",
                                    state === "failed" && "font-medium text-destructive",
                                    state === "complete" && "text-foreground/80"
                                )}
                            >
                                {STEP_LABELS[step]}
                            </p>
                            {state === "active" && video.message && video.message !== STEP_LABELS[step] && (
                                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                    {video.message}
                                </p>
                            )}
                        </div>
                    </li>
                );
            })}
        </ol>
    );
}

function StepIcon({ state }: { state: StepState }) {
    const base =
        "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full";

    switch (state) {
        case "complete":
            return (
                <span className={cn(base, "bg-emerald-500 text-white")}>
                    <Check className="size-3.5" strokeWidth={3} />
                </span>
            );
        case "active":
            return (
                <span className={cn(base, "bg-primary/15 text-primary ring-4 ring-primary/10")}>
                    <LoaderCircle className="size-3.5 animate-spin" />
                </span>
            );
        case "failed":
            return (
                <span className={cn(base, "bg-destructive text-white")}>
                    <X className="size-3.5" strokeWidth={3} />
                </span>
            );
        default:
            return <span className={cn(base, "border-2 bg-card")} />;
    }
}

function LoadingState() {
    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="space-y-6 p-6">
                <div className="flex gap-4">
                    <Skeleton className="size-12 rounded-xl" />
                    <div className="flex-1 space-y-2">
                        <Skeleton className="h-6 w-1/2" />
                        <Skeleton className="h-4 w-1/3" />
                    </div>
                </div>
                <Skeleton className="h-3 w-full rounded-full" />
            </Card>
            <Card className="space-y-4 p-6">
                {Array.from({ length: 5 }, (_, index) => (
                    <Skeleton key={index} className="h-5 w-full" />
                ))}
            </Card>
        </div>
    );
}

function Notice({ title, body }: { title: string; body: string }) {
    return (
        <Card className="flex flex-col items-center px-6 py-16 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <CircleAlert className="size-6" />
            </span>
            <h1 className="mt-4 font-semibold">{title}</h1>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>
            <Link to="/dashboard" className={cn(buttonVariants({ size: "xl" }), "mt-6")}>
                Go to dashboard
            </Link>
        </Card>
    );
}
