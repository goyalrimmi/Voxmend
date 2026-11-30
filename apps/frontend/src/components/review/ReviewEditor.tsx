import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Play, Scissors, Wand2 } from "lucide-react";
import {
    renderVideo,
    type CutKind,
    type VideoAnalysis,
    type VideoCut,
} from "@/api/video.api";
import { usePlaybackClock } from "@/hooks/usePlaybackClock";
import {
    CUT_KIND_LABELS,
    CUT_KIND_ORDER,
    formatDuration,
    formatTimestamp,
    intervalAt,
    mergeIntervals,
    totalLength,
    wordCutIds,
} from "@/lib/cuts";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { TimelineBar } from "./TimelineBar";

/** Seconds of context played before and after a cut when auditioning it. */
const LEAD_IN = 1.2;
const LEAD_OUT = 0.8;

type Piece =
    | { type: "word"; index: number }
    | { type: "cut"; cut: VideoCut; indices: number[] };

export function ReviewEditor({
    videoId,
    analysis,
    mode,
    onCancel,
    onSubmitted,
}: {
    videoId: string;
    analysis: VideoAnalysis;
    /** "edit" re-renders a video that was already rendered. */
    mode: "review" | "edit";
    onCancel?: () => void;
    onSubmitted: () => void;
}) {
    const { words, cuts } = analysis;
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const transcriptRef = useRef<HTMLDivElement | null>(null);
    const auditionRef = useRef<{ until: number } | null>(null);

    const [selected, setSelected] = useState(
        () => new Set(cuts.filter((cut) => cut.enabled).map((cut) => cut.id))
    );
    const [preview, setPreview] = useState(true);
    const [auditioning, setAuditioning] = useState(false);
    const [mediaDuration, setMediaDuration] = useState(0);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");

    const selectedIntervals = useMemo(
        () => mergeIntervals(cuts.filter((cut) => selected.has(cut.id))),
        [cuts, selected]
    );

    const duration = analysis.duration ?? mediaDuration;
    const removedSeconds = totalLength(selectedIntervals);

    const { currentTime, playing } = usePlaybackClock(videoRef, (media) => {
        const audition = auditionRef.current;

        // While auditioning a cut, play it through, then stop.
        if (audition) {
            if (media.currentTime >= audition.until) {
                media.pause();
                auditionRef.current = null;
                setAuditioning(false);
            }
            return;
        }

        if (!preview) return;

        // Preview the result: jump over every selected cut.
        const hit = intervalAt(selectedIntervals, media.currentTime + 0.01);
        if (hit) media.currentTime = hit.end;
    });

    const seek = (time: number) => {
        const media = videoRef.current;
        if (!media) return;

        auditionRef.current = null;
        setAuditioning(false);
        media.currentTime = time;
    };

    // Clicking a word seeks to it (one delegated handler for all words).
    const onTranscriptClick = (event: React.MouseEvent<HTMLDivElement>) => {
        const target = (event.target as HTMLElement).closest<HTMLElement>("[data-word]");
        const index = Number(target?.dataset.word);
        if (target && Number.isInteger(index) && words[index]) seek(words[index].start);
    };

    const playCut = (cut: VideoCut) => {
        const media = videoRef.current;
        if (!media) return;

        auditionRef.current = { until: cut.end + LEAD_OUT };
        setAuditioning(true);
        media.currentTime = Math.max(0, cut.start - LEAD_IN);
        void media.play();
    };

    const toggle = (id: string) =>
        setSelected((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });

    const setMany = (ids: string[], on: boolean) =>
        setSelected((current) => {
            const next = new Set(current);
            for (const id of ids) {
                if (on) next.add(id);
                else next.delete(id);
            }
            return next;
        });

    const kinds = useMemo(
        () =>
            CUT_KIND_ORDER.map((kind) => {
                const ids = cuts.filter((cut) => cut.kind === kind).map((cut) => cut.id);
                return { kind, ids };
            }).filter(({ ids }) => ids.length > 0),
        [cuts]
    );

    // Group consecutive words that belong to the same cut.
    const pieces = useMemo(() => {
        const cutIds = wordCutIds(words, cuts);
        const byId = new Map(cuts.map((cut) => [cut.id, cut]));
        const result: Piece[] = [];

        cutIds.forEach((id, index) => {
            const last = result[result.length - 1];

            if (id === null) {
                result.push({ type: "word", index });
            } else if (last?.type === "cut" && last.cut.id === id) {
                last.indices.push(index);
            } else {
                result.push({ type: "cut", cut: byId.get(id)!, indices: [index] });
            }
        });

        return result;
    }, [words, cuts]);

    const activeWord = findWordAt(words, currentTime);

    // Keep the spoken word in view while playing, without moving the page.
    useEffect(() => {
        const container = transcriptRef.current;
        if (!playing || !container || activeWord < 0) return;

        const element = container.querySelector<HTMLElement>(`[data-word="${activeWord}"]`);
        if (!element) return;

        const top = element.offsetTop - container.offsetTop;
        const bottom = top + element.offsetHeight;

        if (top < container.scrollTop || bottom > container.scrollTop + container.clientHeight) {
            container.scrollTo({ top: top - container.clientHeight / 3, behavior: "smooth" });
        }
    }, [activeWord, playing]);

    const submit = async () => {
        setSubmitting(true);
        setError("");
        videoRef.current?.pause();

        try {
            await renderVideo(
                videoId,
                cuts.filter((cut) => selected.has(cut.id)).map((cut) => cut.id)
            );
            onSubmitted();
        } catch (err) {
            setError(getErrorMessage(err, "Could not start rendering. Please try again."));
            setSubmitting(false);
        }
    };

    const selectedCount = selected.size;

    return (
        <Card>
            <div className="border-b p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                        <h2 className="font-wide text-lg font-bold">
                            {mode === "edit" ? "Edit cuts" : "Review cuts"}
                        </h2>
                        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                            We found {cuts.length} stutter{cuts.length === 1 ? "" : "s"}. Click a
                            highlighted phrase or use the switches to choose what gets removed,
                            then play the video to preview the result.
                        </p>
                    </div>
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setMany(cuts.map((cut) => cut.id), true)}
                        >
                            Select all
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setSelected(new Set())}>
                            Clear
                        </Button>
                    </div>
                </div>

                {kinds.length > 1 && (
                    <div className="mt-4 flex flex-wrap gap-2" aria-label="Toggle by type">
                        {kinds.map(({ kind, ids }) => (
                            <KindChip
                                key={kind}
                                kind={kind}
                                total={ids.length}
                                selected={ids.filter((id) => selected.has(id)).length}
                                onToggle={(on) => setMany(ids, on)}
                            />
                        ))}
                    </div>
                )}
            </div>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_21rem]">
                <div className="min-w-0 space-y-4 p-5 sm:p-6">
                    <video
                        ref={videoRef}
                        src={analysis.originalUrl}
                        controls
                        playsInline
                        preload="metadata"
                        onLoadedMetadata={(event) =>
                            setMediaDuration(event.currentTarget.duration || 0)
                        }
                        className="aspect-video w-full rounded-md bg-black object-contain"
                    />

                    <TimelineBar
                        label="Original video timeline"
                        duration={duration}
                        currentTime={currentTime}
                        onSeek={seek}
                        segments={cuts.map((cut) => ({
                            id: cut.id,
                            start: cut.start,
                            end: cut.end,
                            tone: selected.has(cut.id) ? "cut" : "kept",
                            title: `${CUT_KIND_LABELS[cut.kind]}: “${cut.text}” at ${formatTimestamp(cut.start)}`,
                        }))}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/50 px-4 py-3">
                        <label className="flex items-center gap-3 text-sm font-medium">
                            <Switch checked={preview} onCheckedChange={setPreview} size="sm" />
                            Preview with selected cuts skipped
                        </label>
                        {playing && preview && !auditioning && (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                <Wand2 className="size-3.5" />
                                Playing the cleaned version
                            </span>
                        )}
                    </div>

                    <section aria-labelledby="transcript-heading">
                        <div className="mb-2 flex items-center justify-between gap-3">
                            <h3 id="transcript-heading" className="text-sm font-semibold">
                                Transcript
                            </h3>
                            <Legend />
                        </div>
                        <div
                            ref={transcriptRef}
                            onClick={onTranscriptClick}
                            className="relative max-h-80 overflow-y-auto rounded-md border bg-background p-4 text-[15px] leading-8"
                        >
                            {words.length === 0 ? (
                                <p className="text-sm text-muted-foreground">No speech was detected.</p>
                            ) : (
                                pieces.map((piece) =>
                                    piece.type === "word" ? (
                                        <span key={piece.index}>
                                            <span
                                                data-word={piece.index}
                                                className={cn(
                                                    "cursor-pointer rounded px-0.5 transition-colors hover:bg-muted",
                                                    piece.index === activeWord &&
                                                        "bg-foreground text-background"
                                                )}
                                            >
                                                {words[piece.index].text}
                                            </span>{" "}
                                        </span>
                                    ) : (
                                        <span key={piece.cut.id}>
                                            <button
                                                type="button"
                                                data-word={piece.indices[0]}
                                                aria-pressed={selected.has(piece.cut.id)}
                                                title={`${CUT_KIND_LABELS[piece.cut.kind]} · click to ${selected.has(piece.cut.id) ? "keep" : "remove"}`}
                                                onClick={() => toggle(piece.cut.id)}
                                                className={cn(
                                                    "rounded-[2px] px-1 py-0.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                                                    selected.has(piece.cut.id)
                                                        ? piece.cut.kind === "prolongation"
                                                            ? // The word stays, only the held sound is shortened.
                                                              "bg-mark text-mark-foreground hover:brightness-95"
                                                            : "bg-mark text-mark-foreground line-through decoration-destructive decoration-2 hover:brightness-95"
                                                        : "underline decoration-muted-foreground/60 decoration-dashed underline-offset-4 hover:bg-muted"
                                                )}
                                            >
                                                {piece.indices.map((index) => words[index].text).join(" ")}
                                            </button>{" "}
                                        </span>
                                    )
                                )
                            )}
                        </div>
                    </section>
                </div>

                <aside className="border-t lg:border-t-0 lg:border-l" aria-labelledby="cuts-heading">
                    <div className="flex items-center justify-between px-5 pt-5 pb-3 sm:px-6 lg:px-5">
                        <h3 id="cuts-heading" className="text-sm font-semibold">
                            Edit list
                        </h3>
                        <span className="tc text-[11px] text-muted-foreground">
                            {selectedCount} of {cuts.length} selected
                        </span>
                    </div>
                    <ul className="divide-y border-t lg:max-h-[46rem] lg:overflow-y-auto">
                        {cuts.map((cut, position) => {
                            const on = selected.has(cut.id);

                            return (
                                <li
                                    key={cut.id}
                                    className={cn(
                                        "flex items-center gap-3 border-l-[3px] px-5 py-3 transition-colors sm:px-6 lg:px-4",
                                        on ? "border-l-accent" : "border-l-transparent bg-muted/30"
                                    )}
                                >
                                    <Switch
                                        size="sm"
                                        checked={on}
                                        onCheckedChange={() => toggle(cut.id)}
                                        aria-label={`Remove “${cut.text}” at ${formatTimestamp(cut.start)}`}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => seek(Math.max(0, cut.start - LEAD_IN))}
                                        className="min-w-0 flex-1 text-left"
                                    >
                                        <p className="tc flex items-baseline gap-2 text-[11px] text-muted-foreground">
                                            <span className="text-foreground/50">
                                                {String(position + 1).padStart(3, "0")}
                                            </span>
                                            <span>
                                                {formatTimestamp(cut.start, true)} → {formatTimestamp(cut.end, true)}
                                            </span>
                                            <span className="ml-auto">
                                                −{(cut.end - cut.start).toFixed(1)}s
                                            </span>
                                        </p>
                                        <p
                                            className={cn(
                                                "mt-1 truncate text-sm font-medium",
                                                on
                                                    ? "text-foreground line-through decoration-destructive decoration-2"
                                                    : "text-muted-foreground"
                                            )}
                                        >
                                            {cut.text}
                                        </p>
                                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                                            {CUT_KIND_LABELS[cut.kind]}
                                            {!on && " · kept"}
                                        </p>
                                    </button>
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        onClick={() => playCut(cut)}
                                        aria-label={`Play “${cut.text}” in context`}
                                        title="Play in context"
                                    >
                                        <Play />
                                    </Button>
                                </li>
                            );
                        })}
                    </ul>
                </aside>
            </div>

            <div className="sticky bottom-0 z-10 rounded-b-md border-t bg-card/95 px-4 py-3 backdrop-blur sm:px-6 sm:py-4">
                {error && (
                    <Alert variant="error" className="mb-3">
                        {error}
                    </Alert>
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <p className="text-sm">
                        <span className="tc font-semibold">
                            {selectedCount} cut{selectedCount === 1 ? "" : "s"}
                        </span>{" "}
                        <span className="text-muted-foreground">
                            selected
                            {selectedCount > 0 && duration > 0 && (
                                <>
                                    {" "}· removes {formatDuration(removedSeconds)} (
                                    {Math.round((removedSeconds / duration) * 100)}%)
                                </>
                            )}
                        </span>
                    </p>
                    <div className="flex gap-2">
                        {onCancel && (
                            <Button variant="outline" size="xl" className="max-sm:h-10" onClick={onCancel} disabled={submitting}>
                                Cancel
                            </Button>
                        )}
                        <Button size="xl" className="flex-1 max-sm:h-10 sm:flex-none" onClick={submit} disabled={submitting}>
                            {submitting ? <LoaderCircle className="animate-spin" /> : <Scissors />}
                            {selectedCount === 0
                                ? "Render without cuts"
                                : (
                                  <span>
                                      Apply {selectedCount} cut{selectedCount === 1 ? "" : "s"}
                                      <span className="max-sm:hidden"> and render</span>
                                  </span>
                              )}
                        </Button>
                    </div>
                </div>
            </div>
        </Card>
    );
}

function KindChip({
    kind,
    total,
    selected,
    onToggle,
}: {
    kind: CutKind;
    total: number;
    selected: number;
    onToggle: (on: boolean) => void;
}) {
    const all = selected === total;

    return (
        <button
            type="button"
            aria-pressed={all}
            onClick={() => onToggle(!all)}
            title={all ? `Keep all ${CUT_KIND_LABELS[kind].toLowerCase()}s` : `Remove all ${CUT_KIND_LABELS[kind].toLowerCase()}s`}
            className={cn(
                "inline-flex items-center gap-2 rounded-[4px] border px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                all
                    ? "border-foreground bg-foreground text-background"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
        >
            {CUT_KIND_LABELS[kind]}s
            <span className="tc opacity-70">
                {selected}/{total}
            </span>
        </button>
    );
}

function Legend() {
    return (
        <div className="hidden items-center gap-3 text-xs text-muted-foreground sm:flex">
            <span className="inline-flex items-center gap-1.5">
                <span className="rounded-[2px] bg-mark px-1 text-mark-foreground line-through decoration-destructive decoration-2">
                    word
                </span>
                removed
            </span>
            <span className="inline-flex items-center gap-1.5">
                <span className="underline decoration-muted-foreground/60 decoration-dashed underline-offset-4">
                    word
                </span>
                kept
            </span>
        </div>
    );
}

/** Index of the word being spoken at `time` (binary search), or -1. */
function findWordAt(words: { start: number; end: number }[], time: number): number {
    let lo = 0;
    let hi = words.length - 1;
    let found = -1;

    while (lo <= hi) {
        const mid = (lo + hi) >> 1;

        if (words[mid].start <= time) {
            found = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    if (found < 0) return -1;

    // Between words, keep the last one lit only through a short pause.
    return time <= words[found].end + 0.3 ? found : -1;
}
