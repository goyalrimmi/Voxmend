import type { ReactNode } from "react";
import { AudioLines, Scissors, Zap } from "lucide-react";
import { Logo, LogoMark } from "@/components/brand/Logo";
import { ThemeToggle } from "./ThemeToggle";

const features = [
    {
        icon: AudioLines,
        title: "Accurate transcription",
        body: "Every word is transcribed with precise timestamps.",
    },
    {
        icon: Scissors,
        title: "Automatic stutter removal",
        body: "Repeated words are cut out cleanly, audio and video together.",
    },
    {
        icon: Zap,
        title: "Live progress",
        body: "Watch each step of processing as it happens.",
    },
];

export function AuthLayout({
    title,
    description,
    children,
    footer,
}: {
    title: string;
    description: string;
    children: ReactNode;
    footer: ReactNode;
}) {
    return (
        <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            {/* Brand panel */}
            <aside className="relative hidden overflow-hidden bg-[oklch(0.24_0.09_277)] p-10 text-white lg:flex lg:flex-col xl:p-14">
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-32 -right-24 size-96 rounded-full bg-indigo-500/40 blur-3xl"
                />
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -bottom-40 -left-20 size-96 rounded-full bg-violet-500/30 blur-3xl"
                />

                <div className="relative flex items-center gap-2.5">
                    <LogoMark />
                    <span className="text-lg font-semibold tracking-tight">Voxmend</span>
                </div>

                <div className="relative my-auto max-w-md py-12">
                    <h2 className="text-3xl leading-tight font-semibold tracking-tight xl:text-4xl">
                        Clean, confident videos without the re-takes.
                    </h2>
                    <p className="mt-4 text-base text-indigo-100/80">
                        Upload a recording and Voxmend finds and removes stutters and
                        repeated words for you.
                    </p>

                    <ul className="mt-10 space-y-5">
                        {features.map(({ icon: Icon, title, body }) => (
                            <li key={title} className="flex gap-4">
                                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
                                    <Icon className="size-5" />
                                </span>
                                <div>
                                    <p className="font-medium">{title}</p>
                                    <p className="mt-0.5 text-sm text-indigo-100/70">{body}</p>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>

                <p className="relative text-xs text-indigo-100/50">
                    © {new Date().getFullYear()} Voxmend
                </p>
            </aside>

            {/* Form panel */}
            <main className="flex flex-col px-4 py-6 sm:px-8">
                <div className="flex items-center justify-between">
                    <Logo className="lg:invisible" />
                    <ThemeToggle />
                </div>

                <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
                    <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
                    <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>

                    <div className="mt-8">{children}</div>

                    <p className="mt-8 text-center text-sm text-muted-foreground">{footer}</p>
                </div>
            </main>
        </div>
    );
}
