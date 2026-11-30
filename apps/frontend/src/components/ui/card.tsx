import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

function Card({ className, ...props }: ComponentProps<"div">) {
    return (
        <div
            data-slot="card"
            className={cn(
                "rounded-2xl border bg-card text-card-foreground shadow-xs",
                className
            )}
            {...props}
        />
    );
}

function CardHeader({ className, ...props }: ComponentProps<"div">) {
    return (
        <div
            data-slot="card-header"
            className={cn("flex flex-col gap-1 p-5 sm:p-6", className)}
            {...props}
        />
    );
}

function CardTitle({ className, ...props }: ComponentProps<"h3">) {
    return (
        <h3
            data-slot="card-title"
            className={cn("text-base font-semibold tracking-tight", className)}
            {...props}
        />
    );
}

function CardDescription({ className, ...props }: ComponentProps<"p">) {
    return (
        <p
            data-slot="card-description"
            className={cn("text-sm text-muted-foreground", className)}
            {...props}
        />
    );
}

function CardContent({ className, ...props }: ComponentProps<"div">) {
    return (
        <div
            data-slot="card-content"
            className={cn("px-5 pb-5 sm:px-6 sm:pb-6", className)}
            {...props}
        />
    );
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
