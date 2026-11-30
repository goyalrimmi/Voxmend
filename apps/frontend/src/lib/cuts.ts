import type { CutKind, TranscriptWord, VideoCut } from "@/api/video.api";

export const CUT_KIND_LABELS: Record<CutKind, string> = {
    repetition: "Repetition",
    filler: "Filler word",
    fragment: "Partial word",
    prolongation: "Stretched sound",
};

export const CUT_KIND_ORDER: CutKind[] = ["repetition", "filler", "fragment", "prolongation"];

export type Interval = { start: number; end: number };

/** Sort and merge overlapping or touching intervals (as the renderer does). */
export function mergeIntervals(intervals: Interval[]): Interval[] {
    const sorted = [...intervals].sort((a, b) => a.start - b.start);
    const merged: Interval[] = [];

    for (const { start, end } of sorted) {
        const last = merged[merged.length - 1];

        if (last && start <= last.end + 0.05) {
            last.end = Math.max(last.end, end);
        } else {
            merged.push({ start, end });
        }
    }

    return merged;
}

export function totalLength(intervals: Interval[]): number {
    return intervals.reduce((sum, { start, end }) => sum + (end - start), 0);
}

/** The merged interval containing `time`, if any. */
export function intervalAt(intervals: Interval[], time: number): Interval | undefined {
    return intervals.find(({ start, end }) => time >= start && time < end);
}

/** Where a moment of the original video ends up in the cleaned video. */
export function toEditedTime(merged: Interval[], time: number): number {
    let removed = 0;

    for (const { start, end } of merged) {
        if (time <= start) break;
        removed += Math.min(time, end) - start;
    }

    return Math.max(0, time - removed);
}

/** Positions in the cleaned video where two kept segments were joined. */
export function joinPoints(merged: Interval[]): number[] {
    return merged.map(({ start }) => toEditedTime(merged, start));
}

/**
 * For every transcript word, the id of the cut that removes it (or null).
 * Uses the word indices from analysis, falling back to time overlap.
 */
export function wordCutIds(words: TranscriptWord[], cuts: VideoCut[]): (string | null)[] {
    const ids: (string | null)[] = words.map(() => null);

    for (const cut of cuts) {
        if (cut.firstWord !== null && cut.lastWord !== null) {
            for (let i = cut.firstWord; i <= cut.lastWord && i < ids.length; i++) {
                ids[i] = cut.id;
            }
            continue;
        }

        words.forEach((word, index) => {
            const middle = (word.start + word.end) / 2;
            if (middle >= cut.start && middle < cut.end) ids[index] = cut.id;
        });
    }

    return ids;
}

/** "0:04.5" for short clips, "1:02:03" past an hour. */
export function formatTimestamp(seconds: number, precise = false): string {
    const safe = Math.max(0, seconds);
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    const secText = precise
        ? secs.toFixed(1).padStart(4, "0")
        : Math.floor(secs).toString().padStart(2, "0");

    return hours > 0
        ? `${hours}:${minutes.toString().padStart(2, "0")}:${secText}`
        : `${minutes}:${secText}`;
}

/** "4.3s", "1m 05s". */
export function formatDuration(seconds: number): string {
    if (seconds < 60) return `${seconds.toFixed(1)}s`;

    const minutes = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);

    return `${minutes}m ${secs.toString().padStart(2, "0")}s`;
}
