import { useId } from "react";
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
    // Unique per instance: a duplicate id inside a hidden (display:none) copy
    // would break the gradient reference for every visible copy.
    const gradientId = useId();

    return (
        <svg
            viewBox="0 0 32 32"
            aria-hidden="true"
            className={cn("size-8 shrink-0", className)}
        >
            <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#6366f1" />
                    <stop offset="1" stopColor="#8b5cf6" />
                </linearGradient>
            </defs>
            <rect width="32" height="32" rx="8" fill={`url(#${gradientId})`} />
            <path
                d="M8 11.5h2.6M8 16h4.4M8 20.5h2.6"
                stroke="#fff"
                strokeOpacity=".55"
                strokeWidth="2"
                strokeLinecap="round"
            />
            <path
                d="M14 10l4 12 4-12"
                fill="none"
                stroke="#fff"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

export function Logo({ className }: { className?: string }) {
    return (
        <span className={cn("inline-flex items-center gap-2.5", className)}>
            <LogoMark />
            <span className="text-lg font-semibold tracking-tight">Voxmend</span>
        </span>
    );
}
