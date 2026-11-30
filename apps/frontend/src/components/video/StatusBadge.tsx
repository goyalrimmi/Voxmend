import type { VideoStatus } from "@/api/video.api";
import { STATUS_LABELS, STATUS_STYLES } from "@/lib/video-progress";
import { cn } from "@/lib/utils";

export function StatusBadge({
    status,
    className,
}: {
    status: VideoStatus;
    className?: string;
}) {
    return (
        <span
            className={cn(
                "inline-flex w-fit shrink-0 items-center gap-2 text-xs font-medium whitespace-nowrap",
                className
            )}
        >
            <span
                aria-hidden="true"
                className={cn(
                    "inline-block size-2 rounded-[1px]",
                    STATUS_STYLES[status],
                    status === "PROCESSING" && "animate-pulse"
                )}
            />
            {STATUS_LABELS[status]}
        </span>
    );
}
