import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
    ArrowLeft,
    Check,
    CircleAlert,
    FileVideo2,
    ListChecks,
    LoaderCircle,
    RotateCcw,
    Trash2,
    Upload,
    X,
} from "lucide-react";
import { getVideo, getVideoPlaybackUrl, type Video } from "@/api/video.api";
import { useVideoSocket } from "@/hooks/useVideoSocket";
import { useVideoAnalysis } from "@/hooks/useVideoAnalysis";
import {
    PIPELINE_STEPS,
    RENDER_STEPS,
    STEP_LABELS,
    applyProgress,
    eventToUpdate,
    formatSize,
    isInProgress,
    pipelineStepFor,
    renderStepFor,
    snapshotToUpdate,
    stepLabel,
    type VideoProgressEvent,
    type VideoSnapshot,
    type VideoStep,
} from "@/lib/video-progress";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/video/StatusBadge";
import { ProgressBar } from "@/components/video/ProgressBar";
import { LiveIndicator } from "@/components/video/LiveIndicator";
import { ReviewEditor } from "@/components/review/ReviewEditor";
import { CompareView } from "@/components/review/CompareView";
import { DeleteVideoDialog } from "@/components/video/DeleteVideoDialog";

export default function VideoStatusPage() {
    const { id: videoId = "" } = useParams();

    const [video, setVideo] = useState<Video | null>(null);
    const [notFound, setNotFound] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [editing, setEditing] = useState(false);
    // Bumped on every render request so the analysis is fetched fresh after.
    const [renderCount, setRenderCount] = useState(0);
    const playbackRequestedRef = useRef(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const navigate = useNavigate();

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
                      reviewCuts: snapshot.reviewCuts,
                      duration: snapshot.duration,
                      processedDuration: snapshot.processedDuration,
                      cutsDetected: snapshot.cutsDetected,
                      stuttersRemoved: snapshot.stuttersRemoved,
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
                        ? {
                              ...applyProgress(
                                  current,
                                  {
                                      status: loaded.status,
                                      progress: loaded.processingProgress,
                                      stuttersRemoved: loaded.stuttersRemoved,
                                      cutsDetected: loaded.cutsDetected,
                                      duration: loaded.duration,
                                      processedDuration: loaded.processedDuration,
                                  },
                                  "snapshot"
                              ),
                              reviewCuts: loaded.reviewCuts,
                          }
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

    // The transcript and cuts exist once analysis has finished.
    const status = video?.status;
    const analyzed =
        status === "REVIEW" ||
        status === "COMPLETED" ||
        (status === "FAILED" && video?.cutsDetected != null);
    const analysisKey = analyzed ? `${status}:${renderCount}` : null;
    const analysisState = useVideoAnalysis(videoId, analysisKey);

    const handleSubmitted = () => {
        setEditing(false);
        setRenderCount((count) => count + 1);
        playbackRequestedRef.current = false;
        // Show the queued state right away; live events take over from here.
        setVideo((current) =>
            current
                ? applyProgress(
                      current,
                      {
                          status: "PENDING",
                          progress: 0,
                          step: "queued",
                          message: "Waiting in queue to render",
                      },
                      "live"
                  )
                : current
        );
    };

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
                <StatusView
                    video={video}
                    analysisKey={analysisKey}
                    analysisState={analysisState}
                    editing={editing}
                    onEdit={() => setEditing(true)}
                    onCancelEdit={() => setEditing(false)}
                    onSubmitted={handleSubmitted}
                    onDelete={() => setConfirmDelete(true)}
                />
            )}

            <DeleteVideoDialog
                video={confirmDelete ? video : null}
                onClose={() => setConfirmDelete(false)}
                onDeleted={() =>
                    navigate("/dashboard", {
                        replace: true,
                        state: { deletedFileName: video?.fileName },
                    })
                }
            />
        </>
    );
}

type AnalysisState = ReturnType<typeof useVideoAnalysis>;

function StatusView({
    video,
    analysisKey,
    analysisState,
    editing,
    onEdit,
    onCancelEdit,
    onSubmitted,
    onDelete,
}: {
    video: Video;
    analysisKey: string | null;
    analysisState: AnalysisState;
    editing: boolean;
    onEdit: () => void;
    onCancelEdit: () => void;
    onSubmitted: () => void;
    onDelete: () => void;
}) {
    const failed = video.status === "FAILED";
    const completed = video.status === "COMPLETED";
    const active = isInProgress(video.status);
    const { analysis } = analysisState;
    const canEdit = !!analysis && analysis.cuts.length > 0;

    // Review (or edit) mode: the cut editor takes the full width.
    if (video.status === "REVIEW" || (editing && (completed || failed))) {
        return (
            <div className="space-y-6">
                <VideoHeader video={video} onDelete={onDelete}>
                    {video.status === "REVIEW" && (
                        <p className="mt-4 flex items-start gap-2 rounded-xl bg-sky-500/10 px-4 py-3 text-sm text-sky-800 dark:text-sky-200">
                            <ListChecks className="mt-0.5 size-4 shrink-0" />
                            Analysis complete. Choose which stutters to remove, then render
                            your video.
                        </p>
                    )}
                </VideoHeader>

                {analysis ? (
                    <ReviewEditor
                        key={analysisKey}
                        videoId={video.id}
                        analysis={analysis}
                        mode={video.status === "REVIEW" ? "review" : "edit"}
                        onCancel={video.status === "REVIEW" ? undefined : onCancelEdit}
                        onSubmitted={onSubmitted}
                    />
                ) : analysisState.error ? (
                    <Alert variant="error">
                        <p>{analysisState.error}</p>
                        <Button variant="outline" size="sm" className="mt-3" onClick={analysisState.retry}>
                            <RotateCcw />
                            Try again
                        </Button>
                    </Alert>
                ) : (
                    <EditorSkeleton />
                )}
            </div>
        );
    }

    if (completed) {
        return (
            <div className="space-y-6">
                <VideoHeader video={video} onDelete={onDelete}>
                    <div className="mt-6 border-t pt-6">
                        <CompareView
                            key={analysisKey ?? "none"}
                            video={video}
                            analysis={analysis}
                            onEdit={canEdit ? onEdit : undefined}
                        />
                    </div>
                </VideoHeader>
                <NextActions />
            </div>
        );
    }

    const renderJob = video.cutsDetected != null;
    const steps: readonly VideoStep[] = renderJob
        ? RENDER_STEPS
        : PIPELINE_STEPS.filter((step) => step !== "review" || video.reviewCuts !== false);
    const currentStep = renderJob ? renderStepFor(video) : pipelineStepFor(video);

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-6">
                <VideoHeader video={video} onDelete={onDelete}>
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

                    {failed && (
                        <Alert variant="error" className="mt-6">
                            <p className="font-medium">Processing failed</p>
                            <p className="mt-0.5 opacity-90">
                                {video.message ?? "Video processing failed after all retry attempts."}{" "}
                                {canEdit
                                    ? "Your transcript is saved, so you can review the cuts and try rendering again."
                                    : "Please try uploading the video again."}
                            </p>
                        </Alert>
                    )}
                </VideoHeader>

                {failed && (
                    <NextActions>
                        {canEdit && (
                            <Button size="xl" onClick={onEdit}>
                                <RotateCcw />
                                Review cuts and try again
                            </Button>
                        )}
                    </NextActions>
                )}
            </div>

            <Card className="h-fit">
                <CardHeader className="pb-2">
                    <CardTitle>{renderJob ? "Rendering" : "Pipeline"}</CardTitle>
                </CardHeader>
                <CardContent>
                    <StepTimeline video={video} steps={steps} currentStep={currentStep} />
                </CardContent>
            </Card>
        </div>
    );
}

function VideoHeader({
    video,
    onDelete,
    children,
}: {
    video: Video;
    onDelete: () => void;
    children?: React.ReactNode;
}) {
    return (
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
                <Button
                    variant="outline"
                    onClick={onDelete}
                    aria-label="Delete video"
                    title="Delete video"
                    className="shrink-0 text-muted-foreground hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive max-sm:size-8 max-sm:px-0"
                >
                    <Trash2 />
                    <span className="max-sm:hidden">Delete</span>
                </Button>
            </div>
            {children}
        </Card>
    );
}

function NextActions({ children }: { children?: React.ReactNode }) {
    return (
        <div className="flex flex-wrap gap-2">
            {children}
            <Link
                to="/upload"
                className={buttonVariants({ size: "xl", variant: children ? "outline" : "default" })}
            >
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
    );
}

function EditorSkeleton() {
    return (
        <Card className="space-y-5 p-6">
            <Skeleton className="h-6 w-40" />
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
                <div className="space-y-4">
                    <Skeleton className="aspect-video w-full rounded-xl" />
                    <Skeleton className="h-9 w-full rounded-lg" />
                    <Skeleton className="h-32 w-full rounded-xl" />
                </div>
                <div className="space-y-3">
                    {Array.from({ length: 6 }, (_, index) => (
                        <Skeleton key={index} className="h-12 w-full" />
                    ))}
                </div>
            </div>
        </Card>
    );
}

type StepState = "complete" | "active" | "failed" | "upcoming";

function StepTimeline({
    video,
    steps,
    currentStep,
}: {
    video: Video;
    steps: readonly VideoStep[];
    currentStep: VideoStep;
}) {
    const failed = video.status === "FAILED";
    const completed = video.status === "COMPLETED";
    const currentIndex = steps.indexOf(currentStep);

    return (
        <ol className="relative">
            {steps.map((step, index) => {
                const state: StepState =
                    completed || index < currentIndex
                        ? "complete"
                        : index === currentIndex
                          ? failed
                              ? "failed"
                              : "active"
                          : "upcoming";
                const last = index === steps.length - 1;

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
