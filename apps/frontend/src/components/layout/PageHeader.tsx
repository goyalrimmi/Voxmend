import type { ReactNode } from "react";

export function PageHeader({
    eyebrow,
    title,
    description,
    actions,
}: {
    eyebrow?: string;
    title: string;
    description?: ReactNode;
    actions?: ReactNode;
}) {
    return (
        <header className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="min-w-0">
                {eyebrow && (
                    <p className="text-sm font-medium text-primary">{eyebrow}</p>
                )}
                <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                    {title}
                </h1>
                {description && (
                    <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
                )}
            </div>
            {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
        </header>
    );
}
