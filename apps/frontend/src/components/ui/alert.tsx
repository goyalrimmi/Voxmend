import type { ComponentProps, ReactNode } from "react";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { cn } from "@/lib/utils";

type AlertVariant = "error" | "success" | "info";

const styles: Record<AlertVariant, string> = {
    error: "border-destructive/25 bg-destructive/8 text-destructive",
    success: "border-success/25 bg-success/10 text-success",
    info: "border-primary/20 bg-accent text-accent-foreground",
};

const icons: Record<AlertVariant, ReactNode> = {
    error: <CircleAlert className="mt-0.5 size-4 shrink-0" />,
    success: <CircleCheck className="mt-0.5 size-4 shrink-0" />,
    info: <Info className="mt-0.5 size-4 shrink-0" />,
};

function Alert({
    variant = "info",
    className,
    children,
    ...props
}: ComponentProps<"div"> & { variant?: AlertVariant }) {
    return (
        <div
            role={variant === "error" ? "alert" : "status"}
            className={cn(
                "flex gap-2.5 rounded-xl border px-3.5 py-3 text-sm",
                styles[variant],
                className
            )}
            {...props}
        >
            {icons[variant]}
            <div className="min-w-0">{children}</div>
        </div>
    );
}

export { Alert };
