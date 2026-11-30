import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
    ChevronRight,
    CircleAlert,
    CircleCheck,
    Film,
    ListChecks,
    FileVideo2,
    LoaderCircle,
    RefreshCw,
    Search,
    Trash2,
    Upload,
    type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getVideos, type Video, type VideoStatus } from "@/api/video.api";
import { useVideoSocket } from "@/hooks/useVideoSocket";
import {
    applyProgress,
    eventToUpdate,
    formatSize,
    isInProgress,
    stepLabel,
} from "@/lib/video-progress";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/video/StatusBadge";
import { ProgressBar } from "@/components/video/ProgressBar";
import { LiveIndicator } from "@/components/video/LiveIndicator";
import { DeleteVideoDialog } from "@/components/video/DeleteVideoDialog";

type Filter = "all" | "active" | "review" | "completed" | "failed";

const filterMatches: Record<Filter, (status: VideoStatus) => boolean> = {
    all: () => true,
    active: isInProgress,
    review: (status) => status === "REVIEW",
    completed: (status) => status === "COMPLETED",
    failed: (status) => status === "FAILED",
};

export default function DashboardPage() {
    const { user } = useAuth();

    const [videos, setVideos] = useState<Video[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState("");
    const [filter, setFilter] = useState<Filter>("all");
    const [query, setQuery] = useState("");
    const [pendingDelete, setPendingDelete] = useState<Video | null>(null);

    // Set when arriving here right after deleting a video on its own page.
    const location = useLocation();
    const navigate = useNavigate();
    const [deletedName, setDeletedName] = useState<string | null>(
        () => (location.state as { deletedFileName?: string } | null)?.deletedFileName ?? null
    );

    const knownVideoIdsRef = useRef<Set<string>>(new Set());
    const initialLoadDoneRef = useRef(false);
    const hasConnectedRef = useRef(false);
    // Late progress events for deleted videos must not bring them back.
    const deletedIdsRef = useRef<Set<string>>(new Set());

    const applyVideos = useCallback((data: Video[]) => {
        data = data.filter((video) => !deletedIdsRef.current.has(video.id));
        knownVideoIdsRef.current = new Set(data.map((video) => video.id));

        // A live event may have arrived while the request was in flight,
        // so merge the REST data in as a snapshot rather than replacing.
        setVideos((current) =>
            data.map((fresh) => {
                const existing = current.find((video) => video.id === fresh.id);

                if (!existing) return fresh;

                return applyProgress(
                    {
                        ...existing,
                        ...fresh,
                        status: existing.status,
                        processingProgress: existing.processingProgress,
                    },
                    { status: fresh.status, progress: fresh.processingProgress },
                    "snapshot"
                );
            })
        );
        setError("");
    }, []);

    const handleLoadError = useCallback((err: unknown) => {
        console.error("Failed to load videos:", err);
        setError("Could not load your videos.");
    }, []);

    const handleLoadDone = useCallback(() => {
        initialLoadDoneRef.current = true;
        setLoading(false);
        setRefreshing(false);
    }, []);

    const fetchVideos = useCallback(
        () =>
            getVideos()
                .then(applyVideos, handleLoadError)
                .finally(handleLoadDone),
        [applyVideos, handleLoadError, handleLoadDone]
    );

    const { connectionState } = useVideoSocket({
        onConnect: () => {
            // Resync after a reconnect to pick up anything missed while offline.
            if (hasConnectedRef.current) void fetchVideos();
            hasConnectedRef.current = true;
        },
        onProgress: (event) => {
            if (deletedIdsRef.current.has(event.videoId)) return;

            if (!knownVideoIdsRef.current.has(event.videoId)) {
                // A video uploaded from another tab: load it into the list.
                if (initialLoadDoneRef.current) {
                    knownVideoIdsRef.current.add(event.videoId);
                    void fetchVideos();
                }
                return;
            }

            setVideos((current) =>
                current.map((video) =>
                    video.id === event.videoId
                        ? applyProgress(video, eventToUpdate(event), "live")
                        : video
                )
            );
        },
    });

    useEffect(() => {
        getVideos()
            .then(applyVideos, handleLoadError)
            .finally(handleLoadDone);
    }, [applyVideos, handleLoadError, handleLoadDone]);

    // Drop the router state so a refresh doesn't show the notice again.
    useEffect(() => {
        if (location.state) navigate(location.pathname, { replace: true, state: null });
    }, [location.state, location.pathname, navigate]);

    const handleDeleted = (videoId: string) => {
        deletedIdsRef.current.add(videoId);
        knownVideoIdsRef.current.delete(videoId);
        setDeletedName(pendingDelete?.fileName ?? null);
        setPendingDelete(null);
        setVideos((current) => current.filter((video) => video.id !== videoId));
    };

    const handleRefresh = () => {
        setRefreshing(true);
        void fetchVideos();
    };

    const counts = useMemo(
        () => ({
            all: videos.length,
            active: videos.filter((video) => isInProgress(video.status)).length,
            review: videos.filter((video) => video.status === "REVIEW").length,
            completed: videos.filter((video) => video.status === "COMPLETED").length,
            failed: videos.filter((video) => video.status === "FAILED").length,
        }),
        [videos]
    );

    const visibleVideos = useMemo(() => {
        const needle = query.trim().toLowerCase();

        return videos.filter(
            (video) =>
                filterMatches[filter](video.status) &&
                (!needle || video.fileName.toLowerCase().includes(needle))
        );
    }, [videos, filter, query]);

    const firstName = user?.name?.trim().split(/\s+/)[0];

    return (
        <>
            <PageHeader
                eyebrow="Overview"
                title={firstName ? `Welcome back, ${firstName}` : "Dashboard"}
                description="Track your uploads as they move through the processing pipeline."
                actions={
                    <Link to="/upload" className={buttonVariants({ size: "xl" })}>
                        <Upload />
                        Upload video
                    </Link>
                }
            />

            <section
                aria-label="Summary"
                className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4"
            >
                <StatCard
                    label="In progress"
                    value={counts.active}
                    icon={LoaderCircle}
                    tone="text-primary bg-primary/10"
                    loading={loading}
                />
                <StatCard
                    label="Needs review"
                    value={counts.review}
                    icon={ListChecks}
                    tone="text-sky-600 bg-sky-500/10 dark:text-sky-300"
                    loading={loading}
                    onClick={counts.review > 0 ? () => setFilter("review") : undefined}
                />
                <StatCard
                    label="Completed"
                    value={counts.completed}
                    icon={CircleCheck}
                    tone="text-emerald-600 bg-emerald-500/10 dark:text-emerald-300"
                    loading={loading}
                />
                <StatCard
                    label="Failed"
                    value={counts.failed}
                    icon={CircleAlert}
                    tone="text-red-600 bg-red-500/10 dark:text-red-300"
                    loading={loading}
                />
            </section>

            <Card className="overflow-hidden">
                <div className="flex flex-col gap-4 border-b p-4 sm:p-5">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                            <h2 className="text-base font-semibold tracking-tight">
                                Your videos
                            </h2>
                            <LiveIndicator state={connectionState} />
                        </div>
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={handleRefresh}
                            aria-label="Refresh"
                            title="Refresh"
                            disabled={refreshing}
                        >
                            <RefreshCw className={cn(refreshing && "animate-spin")} />
                        </Button>
                    </div>

                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                        <div
                            role="tablist"
                            aria-label="Filter videos"
                            className="flex gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1"
                        >
                            {(
                                [
                                    ["all", "All"],
                                    ["active", "In progress"],
                                    ["review", "Needs review"],
                                    ["completed", "Completed"],
                                    ["failed", "Failed"],
                                ] as [Filter, string][]
                            ).map(([value, label]) => (
                                <button
                                    key={value}
                                    type="button"
                                    role="tab"
                                    aria-selected={filter === value}
                                    onClick={() => setFilter(value)}
                                    className={cn(
                                        "inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                                        filter === value && "bg-card text-foreground shadow-xs"
                                    )}
                                >
                                    {label}
                                    <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">
                                        {counts[value]}
                                    </span>
                                </button>
                            ))}
                        </div>

                        <div className="relative md:w-64">
                            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                type="search"
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                placeholder="Search by file name"
                                aria-label="Search videos"
                                className="h-9 pl-9"
                            />
                        </div>
                    </div>
                </div>

                {deletedName && (
                    <div className="border-b p-4">
                        <Alert variant="success" className="[&>div]:flex-1">
                            <div className="flex items-center justify-between gap-3">
                                <span className="min-w-0 break-all">
                                    Deleted <span className="font-medium">{deletedName}</span>.
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setDeletedName(null)}
                                    className="shrink-0 text-xs font-medium underline-offset-4 hover:underline"
                                >
                                    Dismiss
                                </button>
                            </div>
                        </Alert>
                    </div>
                )}

                {error && (
                    <div className="border-b p-4">
                        <Alert variant="error">{error}</Alert>
                    </div>
                )}

                {loading ? (
                    <ul className="divide-y">
                        {Array.from({ length: 3 }, (_, index) => (
                            <li key={index} className="flex items-center gap-4 p-4 sm:p-5">
                                <Skeleton className="size-11 rounded-xl" />
                                <div className="flex-1 space-y-2">
                                    <Skeleton className="h-4 w-1/3" />
                                    <Skeleton className="h-3 w-1/4" />
                                </div>
                                <Skeleton className="h-6 w-20 rounded-full" />
                            </li>
                        ))}
                    </ul>
                ) : videos.length === 0 ? (
                    <EmptyState />
                ) : visibleVideos.length === 0 ? (
                    <div className="px-6 py-14 text-center">
                        <p className="font-medium">No matching videos</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                            Try a different filter or search term.
                        </p>
                    </div>
                ) : (
                    <ul className="divide-y">
                        {visibleVideos.map((video) => (
                            <li
                                key={video.id}
                                className="flex items-center transition-colors hover:bg-muted/40 has-[a:focus-visible]:bg-muted/40"
                            >
                                <VideoRow video={video} />
                                <div className="pr-3 sm:pr-4">
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => setPendingDelete(video)}
                                        aria-label={`Delete ${video.fileName}`}
                                        title="Delete video"
                                        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    >
                                        <Trash2 />
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>

            <DeleteVideoDialog
                video={pendingDelete}
                onClose={() => setPendingDelete(null)}
                onDeleted={handleDeleted}
            />
        </>
    );
}

function StatCard({
    label,
    value,
    icon: Icon,
    tone,
    loading,
    onClick,
}: {
    label: string;
    value: number;
    icon: LucideIcon;
    tone: string;
    loading: boolean;
    onClick?: () => void;
}) {
    return (
        <Card
            className={cn(
                "p-4 sm:p-5",
                onClick && "cursor-pointer transition-colors hover:border-sky-500/40"
            )}
            onClick={onClick}
            role={onClick ? "button" : undefined}
            tabIndex={onClick ? 0 : undefined}
            onKeyDown={
                onClick
                    ? (event) => {
                          if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onClick();
                          }
                      }
                    : undefined
            }
        >
            <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium text-muted-foreground">{label}</p>
                <span className={cn("flex size-8 items-center justify-center rounded-lg", tone)}>
                    <Icon className="size-4" />
                </span>
            </div>
            {loading ? (
                <Skeleton className="mt-3 h-8 w-12" />
            ) : (
                <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">
                    {value}
                </p>
            )}
        </Card>
    );
}

const iconTone: Record<VideoStatus, string> = {
    PENDING: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    PROCESSING: "bg-primary/10 text-primary",
    REVIEW: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    COMPLETED: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    FAILED: "bg-red-500/10 text-red-600 dark:text-red-300",
};

function VideoRow({ video }: { video: Video }) {
    const active = isInProgress(video.status);

    return (
        <Link
            to={`/videos/${video.id}`}
            className="group flex min-w-0 flex-1 items-center gap-4 p-4 pr-2 focus-visible:outline-none sm:p-5 sm:pr-3"
        >
            <span
                className={cn(
                    "flex size-11 shrink-0 items-center justify-center rounded-xl",
                    iconTone[video.status]
                )}
            >
                <FileVideo2 className="size-5" />
            </span>

            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                    <p className="truncate font-medium">{video.fileName}</p>
                    <StatusBadge status={video.status} className="sm:hidden" />
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatSize(video.size)} · {formatRelativeTime(video.createdAt)}
                </p>

                {active && (
                    <div className="mt-3 flex items-center gap-3">
                        <ProgressBar
                            value={video.processingProgress}
                            status={video.status}
                            size="sm"
                            label={`${video.fileName} progress`}
                        />
                        <span className="w-9 shrink-0 text-right text-xs font-medium tabular-nums">
                            {video.processingProgress}%
                        </span>
                    </div>
                )}
                {active && (
                    <p className="mt-1.5 truncate text-xs text-muted-foreground">
                        {stepLabel(video)}
                        {video.message &&
                            video.status === "PROCESSING" &&
                            video.message !== stepLabel(video) &&
                            ` · ${video.message}`}
                    </p>
                )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
                <span className="hidden text-xs text-muted-foreground md:inline">
                    {video.status === "COMPLETED"
                        ? "Ready to watch"
                        : video.status === "FAILED"
                          ? "View details"
                          : video.status === "REVIEW"
                            ? typeof video.cutsDetected === "number"
                                ? `${video.cutsDetected} cut${video.cutsDetected === 1 ? "" : "s"} to review`
                                : "Review cuts"
                            : ""}
                </span>
                <StatusBadge status={video.status} className="hidden sm:inline-flex" />
                <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </div>
        </Link>
    );
}

function EmptyState() {
    return (
        <div className="flex flex-col items-center px-6 py-16 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Film className="size-6" />
            </span>
            <h3 className="mt-4 font-semibold">No videos yet</h3>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                Upload your first recording and Voxmend will remove the stutters and
                repeated words for you.
            </p>
            <Link to="/upload" className={cn(buttonVariants({ size: "xl" }), "mt-6")}>
                <Upload />
                Upload a video
            </Link>
        </div>
    );
}
