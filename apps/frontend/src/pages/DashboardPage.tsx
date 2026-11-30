import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { RefreshCw, Search, Trash2, Upload } from "lucide-react";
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
import { formatTimestamp } from "@/lib/cuts";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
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

    const summary = [
        `${counts.all} video${counts.all === 1 ? "" : "s"}`,
        counts.active > 0 && `${counts.active} processing`,
        counts.review > 0 && `${counts.review} waiting for review`,
        counts.failed > 0 && `${counts.failed} failed`,
    ].filter(Boolean);

    return (
        <>
            <PageHeader
                eyebrow={user?.name ? `${user.name.trim()} / library` : "Library"}
                title="Your videos"
                description={
                    loading ? (
                        <Skeleton className="h-4 w-56" />
                    ) : (
                        <span className="tc text-[13px]">{summary.join("  ·  ")}</span>
                    )
                }
                actions={
                    <Link to="/upload" className={buttonVariants({ size: "xl" })}>
                        <Upload />
                        Upload video
                    </Link>
                }
            />

            <div className="flex flex-col gap-3 border-b md:flex-row md:items-end md:justify-between">
                <div
                    role="tablist"
                    aria-label="Filter videos"
                    className="-mb-px flex gap-5 overflow-x-auto"
                >
                    {(
                        [
                            ["all", "All"],
                            ["active", "Processing"],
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
                                "inline-flex shrink-0 items-baseline gap-1.5 border-b-[3px] border-transparent pt-1 pb-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                                filter === value && "border-accent text-foreground"
                            )}
                        >
                            {label}
                            <span className="tc text-[11px] text-muted-foreground">
                                {counts[value]}
                            </span>
                        </button>
                    ))}
                </div>

                <div className="flex items-center gap-3 pb-2.5">
                    <LiveIndicator state={connectionState} />
                    <div className="relative flex-1 md:w-60 md:flex-none">
                        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Find a file"
                            aria-label="Search videos"
                            className="h-9 pl-9"
                        />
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
            </div>

            {deletedName && (
                <Alert variant="success" className="mt-4 [&>div]:flex-1">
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
            )}

            {error && (
                <Alert variant="error" className="mt-4">
                    {error}
                </Alert>
            )}

            {loading ? (
                <ul className="divide-y border-b">
                    {Array.from({ length: 3 }, (_, index) => (
                        <li key={index} className="flex items-center gap-6 py-4">
                            <Skeleton className="h-4 w-1/3" />
                            <Skeleton className="h-4 w-20" />
                            <Skeleton className="ml-auto h-4 w-16" />
                        </li>
                    ))}
                </ul>
            ) : videos.length === 0 ? (
                <EmptyState />
            ) : visibleVideos.length === 0 ? (
                <div className="py-14">
                    <p className="font-medium">Nothing matches.</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Try another filter, or clear the search.
                    </p>
                </div>
            ) : (
                <div>
                    <div
                        aria-hidden="true"
                        className="tc hidden grid-cols-[minmax(0,1fr)_9rem_5.5rem_6rem_7rem_2.5rem] gap-4 border-b py-2 text-[11px] tracking-[0.12em] text-muted-foreground uppercase md:grid"
                    >
                        <span>Name</span>
                        <span>Status</span>
                        <span className="text-right">Length</span>
                        <span className="text-right">Cuts</span>
                        <span className="text-right">Added</span>
                        <span />
                    </div>
                    <ul className="divide-y border-b">
                        {visibleVideos.map((video) => (
                            <li
                                key={video.id}
                                className="group/row relative flex items-center transition-colors hover:bg-card has-[a:focus-visible]:bg-card"
                            >
                                <VideoRow video={video} />
                                <div className="w-10 shrink-0 text-right md:pr-0">
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => setPendingDelete(video)}
                                        aria-label={`Delete ${video.fileName}`}
                                        title="Delete video"
                                        className="text-muted-foreground opacity-60 group-hover/row:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100"
                                    >
                                        <Trash2 />
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <DeleteVideoDialog
                video={pendingDelete}
                onClose={() => setPendingDelete(null)}
                onDeleted={handleDeleted}
            />
        </>
    );
}

function cutsText(video: Video): string {
    if (video.status === "COMPLETED" && typeof video.stuttersRemoved === "number") {
        return `${video.stuttersRemoved} removed`;
    }
    if (typeof video.cutsDetected === "number") return `${video.cutsDetected} found`;
    return "—";
}

function VideoRow({ video }: { video: Video }) {
    const active = isInProgress(video.status);

    return (
        <Link
            to={`/videos/${video.id}`}
            className="flex min-w-0 flex-1 flex-col gap-1 py-3.5 pr-2 focus-visible:outline-none md:grid md:grid-cols-[minmax(0,1fr)_9rem_5.5rem_6rem_7rem] md:items-center md:gap-4 md:pr-4"
        >
            <div className="min-w-0">
                <p className="truncate font-medium">
                    {video.status === "REVIEW" ? (
                        <span className="hl">{video.fileName}</span>
                    ) : (
                        video.fileName
                    )}
                </p>
                <p className="tc mt-0.5 text-[11px] text-muted-foreground">
                    {formatSize(video.size)}
                    <span className="md:hidden">
                        {" · "}
                        {formatRelativeTime(video.createdAt)}
                    </span>
                </p>
                {active && (
                    <div className="mt-2 flex max-w-md items-center gap-3">
                        <ProgressBar
                            value={video.processingProgress}
                            status={video.status}
                            size="sm"
                            label={`${video.fileName} progress`}
                        />
                        <span className="tc w-9 shrink-0 text-right text-[11px]">
                            {video.processingProgress}%
                        </span>
                    </div>
                )}
                {active && (
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                        {stepLabel(video)}
                        {video.message &&
                            video.status === "PROCESSING" &&
                            video.message !== stepLabel(video) &&
                            ` · ${video.message}`}
                    </p>
                )}
            </div>

            <StatusBadge status={video.status} />
            <span className="tc hidden text-right text-[13px] md:block">
                {typeof video.duration === "number" ? formatTimestamp(video.duration) : "—"}
            </span>
            <span className="tc hidden text-right text-[13px] text-muted-foreground md:block">
                {cutsText(video)}
            </span>
            <span className="hidden text-right text-[13px] text-muted-foreground md:block">
                {formatRelativeTime(video.createdAt)}
            </span>
        </Link>
    );
}

function EmptyState() {
    return (
        <div className="grid gap-8 py-14 md:grid-cols-[1fr_auto] md:items-end">
            <div>
                <p className="font-wide text-2xl font-bold">Nothing here yet.</p>
                <p className="mt-2 max-w-md text-muted-foreground">
                    Upload a recording. Voxmend transcribes it, marks the stutters and
                    repeated words, and lets you pick which ones to cut.
                </p>
            </div>
            <Link to="/upload" className={cn(buttonVariants({ size: "xl" }), "w-fit")}>
                <Upload />
                Upload a video
            </Link>
        </div>
    );
}
