import { useEffect, useMemo, useRef, useState } from "react";
import {
    ChevronLeft,
    ChevronRight,
    ExternalLink,
    LoaderCircle,
    Pencil,
    Sparkles,
} from "lucide-react";
import type { Video, VideoAnalysis } from "@/api/video.api";
import { usePlaybackClock } from "@/hooks/usePlaybackClock";
import {
    CUT_KIND_LABELS,
    formatDuration,
    joinPoints,
    mergeIntervals,
} from "@/lib/cuts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { TimelineBar, type TimelineSegment } from "./TimelineBar";

type View = "side" | "after" | "before";
type Side = "before" | "after";

const LEAD_IN = 1.2;

export function CompareView({
    video,
    analysis,
    onEdit,
}: {
    video: Video;
    analysis: VideoAnalysis | null;
    onEdit?: () => void;
}) {
    const [view, setView] = useState<View>("side");
    const [playingSide, setPlayingSide] = useState<Side | null>(null);

    const appliedCuts = useMemo(
        () => (analysis?.cuts ?? []).filter((cut) => cut.enabled),
        [analysis]
    );
    const merged = useMemo(() => mergeIntervals(appliedCuts), [appliedCuts]);

    const originalDuration = analysis?.duration ?? video.duration ?? null;
    const cleanedDuration = analysis?.processedDuration ?? video.processedDuration ?? null;
    const stuttersRemoved = analysis?.stuttersRemoved ?? video.stuttersRemoved;
    const removed =
        originalDuration !== null && cleanedDuration !== null
            ? Math.max(0, originalDuration - cleanedDuration)
            : null;

    const summary =
        typeof stuttersRemoved === "number"
            ? stuttersRemoved === 0
                ? "No cuts were applied, so your video is unchanged."
                : `${stuttersRemoved} stutter${stuttersRemoved === 1 ? "" : "s"} removed.`
            : "Here's your processed video.";

    return (
        <section>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                        <Sparkles className="size-4" />
                    </span>
                    <div>
                        <h2 className="font-semibold">Done! Your video is ready</h2>
                        <p className="text-sm text-muted-foreground">{summary}</p>
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    {onEdit && (
                        <Button variant="outline" onClick={onEdit}>
                            <Pencil />
                            Edit cuts
                        </Button>
                    )}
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
            </div>

            {originalDuration !== null && cleanedDuration !== null && (
                <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="Original" value={formatDuration(originalDuration)} />
                    <Stat label="Cleaned" value={formatDuration(cleanedDuration)} />
                    <Stat
                        label="Time saved"
                        value={removed !== null ? formatDuration(removed) : "–"}
                        hint={
                            removed !== null && originalDuration > 0
                                ? `${Math.round((removed / originalDuration) * 100)}% shorter`
                                : undefined
                        }
                        highlight
                    />
                    <Stat
                        label="Cuts applied"
                        value={String(stuttersRemoved ?? appliedCuts.length)}
                    />
                </dl>
            )}

            {analysis && video.playbackUrl ? (
                <>
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                        <h3 className="text-sm font-semibold">Before and after</h3>
                        <div
                            className="inline-flex rounded-lg bg-muted/60 p-1"
                            role="group"
                            aria-label="Comparison layout"
                        >
                            {(
                                [
                                    ["side", "Side by side"],
                                    ["before", "Original"],
                                    ["after", "Cleaned"],
                                ] as [View, string][]
                            ).map(([value, label]) => (
                                <button
                                    key={value}
                                    type="button"
                                    aria-pressed={view === value}
                                    onClick={() => setView(value)}
                                    className={cn(
                                        "rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
                                        view === value && "bg-card text-foreground shadow-xs"
                                    )}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div
                        className={cn(
                            "mt-4 grid gap-5",
                            view === "side" && "lg:grid-cols-2"
                        )}
                    >
                        {view !== "after" && (
                            <ComparePlayer
                                label="Original"
                                tone="before"
                                src={analysis.originalUrl}
                                duration={originalDuration ?? 0}
                                segments={appliedCuts.map(
                                    (cut): TimelineSegment => ({
                                        id: cut.id,
                                        start: cut.start,
                                        end: cut.end,
                                        tone: "cut",
                                        title: `Removed ${CUT_KIND_LABELS[cut.kind].toLowerCase()}: “${cut.text}”`,
                                    })
                                )}
                                marks={merged.map((cut) => cut.start)}
                                markName="cut"
                                hint="Red marks show what was removed."
                                shouldPause={playingSide === "after"}
                                onPlay={() => setPlayingSide("before")}
                            />
                        )}
                        {view !== "before" && (
                            <ComparePlayer
                                label="Cleaned"
                                tone="after"
                                src={video.playbackUrl}
                                duration={cleanedDuration ?? 0}
                                ticks={joinPoints(merged)}
                                marks={joinPoints(merged)}
                                markName="edit"
                                hint="Green marks show where the video was joined."
                                shouldPause={playingSide === "before"}
                                onPlay={() => setPlayingSide("after")}
                            />
                        )}
                    </div>
                </>
            ) : video.playbackUrl ? (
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

function Stat({
    label,
    value,
    hint,
    highlight,
}: {
    label: string;
    value: string;
    hint?: string;
    highlight?: boolean;
}) {
    return (
        <div
            className={cn(
                "rounded-xl border p-3",
                highlight && "border-emerald-500/30 bg-emerald-500/5"
            )}
        >
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd
                className={cn(
                    "mt-1 text-lg font-semibold tracking-tight tabular-nums",
                    highlight && "text-emerald-700 dark:text-emerald-300"
                )}
            >
                {value}
            </dd>
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
    );
}

function ComparePlayer({
    label,
    tone,
    src,
    duration,
    segments,
    ticks,
    marks,
    markName,
    hint,
    shouldPause,
    onPlay,
}: {
    label: string;
    tone: Side;
    src: string;
    duration: number;
    segments?: TimelineSegment[];
    ticks?: number[];
    /** Moments to step through with the previous/next buttons. */
    marks: number[];
    markName: string;
    hint: string;
    shouldPause: boolean;
    onPlay: () => void;
}) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [mediaDuration, setMediaDuration] = useState(0);
    const { currentTime } = usePlaybackClock(videoRef);
    const total = duration || mediaDuration;

    // Only one player makes sound at a time.
    useEffect(() => {
        if (shouldPause) videoRef.current?.pause();
    }, [shouldPause]);

    const seek = (time: number, play = false) => {
        const media = videoRef.current;
        if (!media) return;

        media.currentTime = Math.max(0, time);
        if (play) void media.play();
    };

    const next = marks.find((mark) => mark - LEAD_IN > currentTime + 0.05);
    const previous = [...marks].reverse().find((mark) => mark - LEAD_IN < currentTime - 0.5);

    return (
        <div className="min-w-0">
            <div className="mb-2 flex items-center justify-between gap-2">
                <span
                    className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                        tone === "before"
                            ? "bg-muted text-muted-foreground"
                            : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    )}
                >
                    {tone === "before" ? "Before" : "After"} · {label}
                </span>
                {marks.length > 0 && (
                    <div className="flex items-center gap-1">
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={previous === undefined}
                            onClick={() => previous !== undefined && seek(previous - LEAD_IN, true)}
                            aria-label={`Play previous ${markName}`}
                            title={`Previous ${markName}`}
                        >
                            <ChevronLeft />
                        </Button>
                        <span className="text-xs text-muted-foreground tabular-nums">
                            {marks.length} {markName}
                            {marks.length === 1 ? "" : "s"}
                        </span>
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={next === undefined}
                            onClick={() => next !== undefined && seek(next - LEAD_IN, true)}
                            aria-label={`Play next ${markName}`}
                            title={`Next ${markName}`}
                        >
                            <ChevronRight />
                        </Button>
                    </div>
                )}
            </div>

            <video
                ref={videoRef}
                src={src}
                controls
                playsInline
                preload="metadata"
                onPlay={onPlay}
                onLoadedMetadata={(event) => setMediaDuration(event.currentTarget.duration || 0)}
                className="aspect-video w-full rounded-xl bg-black object-contain"
            />

            <div className="mt-3">
                <TimelineBar
                    label={`${label} video timeline`}
                    duration={total}
                    currentTime={currentTime}
                    segments={segments}
                    ticks={ticks}
                    onSeek={(time) => seek(time)}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                    {hint} Use the arrows to jump to each one.
                </p>
            </div>
        </div>
    );
}
