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
    const live = status === "PROCESSING";

    return (
        <span
            className={cn(
                "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
                STATUS_STYLES[status],
                className
            )}
        >
            <span className="relative flex size-1.5">
                {live && (
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60" />
                )}
                <span className="relative inline-flex size-1.5 rounded-full bg-current" />
            </span>
            {STATUS_LABELS[status]}
        </span>
    );
}
