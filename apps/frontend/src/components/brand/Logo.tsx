import { cn } from "@/lib/utils";

/**
 * A waveform with one bar cut out and the gap marked in highlighter yellow:
 * what the app does to a recording.
 */
export function LogoMark({ className }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 32 32"
            aria-hidden="true"
            className={cn("size-7 shrink-0 text-foreground", className)}
        >
            <rect width="32" height="32" rx="5" fill="currentColor" />
            <rect x="13" y="7" width="6" height="18" rx="1" fill="#f2c230" />
            <g stroke="var(--background)" strokeWidth="2.4" strokeLinecap="round">
                <path d="M7 13.5v5M11 10v12M21 11v10M25 14v4" />
            </g>
        </svg>
    );
}

export function Logo({ className }: { className?: string }) {
    return (
        <span className={cn("inline-flex items-center gap-2", className)}>
            <LogoMark />
            <span className="font-wide text-[1.05rem] font-bold tracking-tight lowercase">
                voxmend
            </span>
        </span>
    );
}
