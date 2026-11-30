import type { VideoStatus } from "@/api/video.api";
import { cn } from "@/lib/utils";

const fill: Record<VideoStatus, string> = {
    PENDING: "bg-warning",
    PROCESSING: "bg-accent",
    REVIEW: "bg-info",
    COMPLETED: "bg-success",
    FAILED: "bg-destructive",
};

export function ProgressBar({
    value,
    status,
    size = "md",
    label,
}: {
    value: number;
    status: VideoStatus;
    size?: "sm" | "md" | "lg";
    label?: string;
}) {
    return (
        <div
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            className={cn(
                "w-full overflow-hidden rounded-[2px] bg-muted",
                size === "sm" && "h-1.5",
                size === "md" && "h-2",
                size === "lg" && "h-3"
            )}
        >
            <div
                className={cn(
                    "h-full transition-[width] duration-700 ease-out",
                    fill[status],
                    status === "PROCESSING" && "hatch"
                )}
                style={{ width: `${Math.max(value, status === "PENDING" ? 2 : 0)}%` }}
            />
        </div>
    );
}
