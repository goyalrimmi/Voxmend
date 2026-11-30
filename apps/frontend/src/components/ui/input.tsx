import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: ComponentProps<"input">) {
    return (
        <input
            type={type}
            data-slot="input"
            className={cn(
                "h-10 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm transition-[color,box-shadow,border-color] outline-none",
                "placeholder:text-muted-foreground/70",
                "focus-visible:border-foreground focus-visible:ring-3 focus-visible:ring-accent/60",
                "disabled:cursor-not-allowed disabled:opacity-50",
                "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
                className
            )}
            {...props}
        />
    );
}

export { Input };
