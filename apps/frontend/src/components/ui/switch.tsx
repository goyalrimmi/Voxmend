import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type SwitchProps = Omit<ComponentProps<"button">, "onChange" | "role"> & {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    size?: "sm" | "md";
};

/** An accessible on/off toggle (role="switch"). */
function Switch({
    checked,
    onCheckedChange,
    size = "md",
    className,
    disabled,
    ...props
}: SwitchProps) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onCheckedChange(!checked)}
            className={cn(
                "relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
                size === "md" ? "h-6 w-10" : "h-5 w-8",
                checked ? "bg-foreground dark:bg-accent" : "bg-input dark:bg-input/80",
                className
            )}
            {...props}
        >
            <span
                aria-hidden="true"
                className={cn(
                    "pointer-events-none block rounded-full bg-card shadow-sm ring-0 transition-transform",
                    size === "md" ? "size-5" : "size-4",
                    checked
                        ? size === "md"
                            ? "translate-x-4"
                            : "translate-x-3"
                        : "translate-x-0.5"
                )}
            />
        </button>
    );
}

export { Switch };
