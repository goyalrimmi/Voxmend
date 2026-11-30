import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
    getVideos,
    getVideoPlaybackUrl,
    type Video,
} from "../api/video.api";
import { useVideoSocket } from "@/hooks/useVideoSocket";
import {
    STATUS_STYLES,
    applyProgress,
    eventToUpdate,
    formatSize,
    stepLabel,
} from "@/lib/video-progress";

export default function DashboardPage() {
    const { user, logout } = useAuth();
    const navigate = useNavigate();

    const [videos, setVideos] = useState<Video[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [playbackUrls, setPlaybackUrls] = useState<Record<string, string>>({});

    const playbackRequestedRef = useRef<Set<string>>(new Set());
    const knownVideoIdsRef = useRef<Set<string>>(new Set());
    const initialLoadDoneRef = useRef(false);
    const hasConnectedRef = useRef(false);

    const applyVideos = useCallback((data: Video[]) => {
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

    // COMPLETED events carry a playback URL. Videos that were already done
    // when the page loaded get theirs from the REST endpoint.
    useEffect(() => {
        for (const video of videos) {
            if (
                video.status !== "COMPLETED" ||
                video.playbackUrl ||
                playbackRequestedRef.current.has(video.id)
            ) {
                continue;
            }

            playbackRequestedRef.current.add(video.id);

            getVideoPlaybackUrl(video.id)
                .then((url) =>
                    setPlaybackUrls((current) => ({ ...current, [video.id]: url }))
                )
                .catch((err) => {
                    console.error("Could not get playback URL:", err);
                    playbackRequestedRef.current.delete(video.id);
                });
        }
    }, [videos]);

    const handleRefresh = () => {
        void fetchVideos();
    };

    const handleLogout = () => {
        logout();
        navigate("/login");
    };

    const bannerError =
        error ||
        (connectionState === "reconnecting"
            ? "Real-time connection lost. Reconnecting..."
            : "");

    const totalVideos = videos.length;

    const processingVideos = videos.filter(
        (video) =>
            video.status === "PENDING" ||
            video.status === "PROCESSING"
    ).length;

    const completedVideos = videos.filter(
        (video) => video.status === "COMPLETED"
    ).length;

    const failedVideos = videos.filter(
        (video) => video.status === "FAILED"
    ).length;

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 md:flex">
            <aside className="flex w-full flex-col bg-slate-950 p-5 text-white md:min-h-screen md:w-64 md:shrink-0">
                <div className="mb-8 flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500 text-xl font-bold">
                        V
                    </div>
                    <div>
                        <h1 className="text-xl font-bold">Voxmend</h1>
                        <p className="text-xs text-slate-400">
                            Video Processing Platform
                        </p>
                    </div>
                </div>

                <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-500">
                    Workspace
                </p>

                <nav className="flex gap-2 md:flex-col">
                    <a
                        href="#overview"
                        className="rounded-lg bg-indigo-500/20 px-4 py-3 text-sm text-indigo-300"
                    >
                        Overview
                    </a>
                    <a
                        href="#videos"
                        className="rounded-lg px-4 py-3 text-sm text-slate-300 hover:bg-slate-800"
                    >
                        Videos
                    </a>
                </nav>

                <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-4 md:mt-auto">
                    <p className="text-sm font-medium">
                        Distributed processing
                    </p>
                    <p className="mt-1 text-xs leading-5 text-slate-400">
                        Monitor your video processing pipeline.
                    </p>
                </div>

                <button
                    onClick={handleLogout}
                    className="mt-4 rounded-lg px-4 py-3 text-left text-sm text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                    Log out
                </button>
            </aside>

            <main
                id="overview"
                className="min-w-0 flex-1 p-5 sm:p-8 lg:p-10"
            >
                <header className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                    <div>
                        <p className="text-sm font-medium text-indigo-600">
                            Workspace overview
                        </p>
                        <h2 className="mt-1 text-3xl font-bold">
                            Dashboard
                        </h2>
                        <p className="mt-2 text-sm text-slate-500">
                            Welcome back, {user?.name ?? "User"}. Here's your pipeline.
                        </p>
                    </div>

                    <button
                        onClick={() => navigate("/upload")}
                        className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
                    >
                        + Upload video
                    </button>
                </header>

                <section className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                        { label: "Total Videos", value: totalVideos },
                        { label: "Processing", value: processingVideos },
                        { label: "Completed", value: completedVideos },
                        { label: "Failed", value: failedVideos },
                    ].map((stat) => (
                        <article
                            key={stat.label}
                            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                        >
                            <p className="text-sm font-medium text-slate-500">
                                {stat.label}
                            </p>
                            <p className="mt-4 text-3xl font-bold">
                                {stat.value}
                            </p>
                        </article>
                    ))}
                </section>

                <section
                    id="videos"
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                >
                    <div className="flex flex-col justify-between gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center">
                        <div>
                            <h3 className="text-lg font-semibold">
                                Your videos
                            </h3>
                            <p className="mt-1 text-sm text-slate-500">
                                Processing status updates in real time.
                            </p>
                        </div>

                        <button
                            onClick={handleRefresh}
                            className="w-fit rounded-lg border border-slate-200 px-4 py-2 text-sm hover:bg-slate-50"
                        >
                            Refresh
                        </button>
                    </div>

                    {bannerError && (
                        <p className="border-b border-red-100 bg-red-50 p-4 text-sm text-red-700">
                            {bannerError}
                        </p>
                    )}

                    {loading ? (
                        <p className="p-8 text-center text-sm text-slate-500">
                            Loading your videos...
                        </p>
                    ) : videos.length === 0 ? (
                        <div className="p-10 text-center">
                            <h3 className="font-semibold">
                                No videos uploaded yet
                            </h3>
                            <p className="mt-2 text-sm text-slate-500">
                                Upload a video to start processing.
                            </p>
                            <button
                                onClick={() => navigate("/upload")}
                                className="mt-5 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
                            >
                                Select a video
                            </button>
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100">
                            {videos.map((video) => (
                                <article
                                    key={video.id}
                                    className="p-5 sm:p-6"
                                >
                                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                                        <div className="min-w-0">
                                            <p className="break-all font-semibold text-slate-800">
                                                {video.fileName}
                                            </p>
                                            <p className="mt-1 text-xs text-slate-500">
                                                {formatSize(video.size)} ·{" "}
                                                {new Date(video.createdAt).toLocaleString()}
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-3">
                                            <span
                                                className={`w-fit rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLES[video.status]}`}
                                            >
                                                {video.status}
                                            </span>
                                            <Link
                                                to={`/videos/${video.id}`}
                                                className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                                            >
                                                View status
                                            </Link>
                                        </div>
                                    </div>

                                    <div className="mt-4">
                                        <div className="mb-2 flex justify-between text-xs text-slate-500">
                                            <span className="truncate">
                                                {stepLabel(video)}
                                                {video.message &&
                                                    video.status === "PROCESSING" && (
                                                        <span className="text-slate-400">
                                                            {" "}· {video.message}
                                                        </span>
                                                    )}
                                            </span>
                                            <span>
                                                {video.processingProgress}%
                                            </span>
                                        </div>

                                        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                                            <div
                                                className={`h-full rounded-full transition-all duration-500 ${
                                                    video.status === "FAILED"
                                                        ? "bg-red-500"
                                                        : "bg-indigo-600"
                                                }`}
                                                style={{
                                                    width: `${video.processingProgress}%`,
                                                }}
                                            />
                                        </div>
                                    </div>

                                    {video.status === "COMPLETED" && (
                                        <div className="mt-4">
                                            {video.playbackUrl ?? playbackUrls[video.id] ? (
                                                <video
                                                    key={video.playbackUrl ?? playbackUrls[video.id]}
                                                    src={video.playbackUrl ?? playbackUrls[video.id]}
                                                    controls
                                                    className="w-full max-w-3xl rounded-xl bg-black"
                                                />
                                            ) : (
                                                <p className="text-sm text-slate-500">
                                                    Preparing processed video...
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </article>
                            ))}
                        </div>
                    )}
                </section>

                <footer className="mt-8 text-xs text-slate-400">
                    Voxmend · Distributed video processing · Signed in as{" "}
                    {user?.email ?? "—"}
                </footer>
            </main>
        </div>
    );
}
