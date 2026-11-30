import type { ConnectionState } from "@/hooks/useVideoSocket";
import { cn } from "@/lib/utils";

export function LiveIndicator({ state }: { state: ConnectionState }) {
    const connected = state === "connected";

    return (
        <span
            className={cn(
                "inline-flex items-center gap-1.5 text-xs font-medium",
                connected ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
            )}
        >
            <span className="relative flex size-2">
                {connected && (
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-50" />
                )}
                <span className="relative inline-flex size-2 rounded-full bg-current" />
            </span>
            {connected ? "Live" : state === "connecting" ? "Connecting" : "Reconnecting"}
        </span>
    );
}
