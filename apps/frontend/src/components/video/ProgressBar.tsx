import type { VideoStatus } from "@/api/video.api";
import { cn } from "@/lib/utils";

const fill: Record<VideoStatus, string> = {
    PENDING: "bg-amber-500",
    PROCESSING: "bg-primary",
    REVIEW: "bg-sky-500",
    COMPLETED: "bg-emerald-500",
    FAILED: "bg-red-500",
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
                "w-full overflow-hidden rounded-full bg-muted",
                size === "sm" && "h-1.5",
                size === "md" && "h-2",
                size === "lg" && "h-3"
            )}
        >
            <div
                className={cn(
                    "relative h-full rounded-full transition-[width] duration-700 ease-out",
                    fill[status]
                )}
                style={{ width: `${Math.max(value, status === "PENDING" ? 2 : 0)}%` }}
            >
                {status === "PROCESSING" && (
                    <span className="absolute inset-0 animate-pulse rounded-full bg-white/25" />
                )}
            </div>
        </div>
    );
}
