import type { KeyboardEvent, MouseEvent } from "react";
import { formatTimestamp } from "@/lib/cuts";
import { cn } from "@/lib/utils";

export type TimelineSegment = {
    id: string;
    start: number;
    end: number;
    title: string;
    tone: "cut" | "kept";
};

/**
 * A scrubbable bar for a video: shows the playhead, marked segments (cuts)
 * and tick marks (joins). Clicking anywhere seeks there.
 */
export function TimelineBar({
    duration,
    currentTime,
    segments = [],
    ticks = [],
    onSeek,
    label,
}: {
    duration: number;
    currentTime: number;
    segments?: TimelineSegment[];
    ticks?: number[];
    onSeek: (time: number) => void;
    label: string;
}) {
    const percent = (time: number) =>
        duration > 0 ? `${Math.min(100, Math.max(0, (time / duration) * 100))}%` : "0%";

    const seekFromPointer = (event: MouseEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const fraction = (event.clientX - rect.left) / rect.width;
        onSeek(Math.max(0, Math.min(duration, fraction * duration)));
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const step = event.shiftKey ? 5 : 1;

        if (event.key === "ArrowRight") {
            event.preventDefault();
            onSeek(Math.min(duration, currentTime + step));
        } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            onSeek(Math.max(0, currentTime - step));
        }
    };

    return (
        <div>
            <div
                role="slider"
                tabIndex={0}
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(currentTime)}
                aria-valuetext={`${formatTimestamp(currentTime)} of ${formatTimestamp(duration)}`}
                onClick={seekFromPointer}
                onKeyDown={onKeyDown}
                className="group relative h-9 cursor-pointer overflow-hidden rounded-[3px] border bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
            >
                {/* Played portion */}
                <div
                    className="absolute inset-y-0 left-0 bg-foreground/[0.07]"
                    style={{ width: percent(currentTime) }}
                />

                {segments.map((segment) => (
                    <div
                        key={segment.id}
                        title={segment.title}
                        className={cn(
                            "absolute inset-y-1.5 min-w-[3px] rounded-[2px]",
                            segment.tone === "cut"
                                ? "bg-destructive/80"
                                : "border border-dashed border-muted-foreground/50 bg-transparent"
                        )}
                        style={{
                            left: percent(segment.start),
                            width: percent(segment.end - segment.start),
                        }}
                    />
                ))}

                {ticks.map((at, index) => (
                    <div
                        key={index}
                        className="absolute inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-success/80"
                        style={{ left: percent(at) }}
                    />
                ))}

                {/* Playhead */}
                <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground before:absolute before:top-0 before:left-1/2 before:size-2 before:-translate-x-1/2 before:bg-accent"
                    style={{ left: percent(currentTime) }}
                />
            </div>
            <div className="tc mt-1 flex justify-between text-[11px] text-muted-foreground">
                <span>{formatTimestamp(currentTime)}</span>
                <span>{formatTimestamp(duration)}</span>
            </div>
        </div>
    );
}
