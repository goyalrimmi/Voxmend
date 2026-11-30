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
                    <p className="tc text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                        {eyebrow}
                    </p>
                )}
                <h1 className="font-wide mt-2 text-3xl leading-[1.05] font-bold sm:text-[2.6rem]">
                    {title}
                </h1>
                {description && (
                    <div className="mt-3 max-w-xl text-[0.95rem] text-muted-foreground">
                        {description}
                    </div>
                )}
            </div>
            {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
        </header>
    );
}
