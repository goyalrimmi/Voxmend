import type { ConnectionState } from "@/hooks/useVideoSocket";
import { cn } from "@/lib/utils";

export function LiveIndicator({ state }: { state: ConnectionState }) {
    const connected = state === "connected";

    return (
        <span
            className={cn(
                "tc inline-flex items-center gap-1.5 text-[11px] font-medium tracking-wide uppercase",
                connected ? "text-success" : "text-warning"
            )}
        >
            <span className="relative flex size-1.5">
                {connected && (
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-50" />
                )}
                <span className="relative inline-flex size-1.5 rounded-full bg-current" />
            </span>
            {connected ? "Live" : state === "connecting" ? "Connecting" : "Reconnecting"}
        </span>
    );
}
