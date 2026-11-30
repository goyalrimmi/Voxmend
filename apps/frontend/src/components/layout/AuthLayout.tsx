import type { ReactNode } from "react";
import { Logo } from "@/components/brand/Logo";
import { ThemeToggle } from "./ThemeToggle";

type Token = string | { cut: string } | { keep: string };

/** A sample transcript, marked up the way the review screen marks it. */
const sample: { at: string; words: Token[] }[] = [
    { at: "00:00:02.40", words: ["Hi", "everyone,", { cut: "um," }, "today"] },
    { at: "00:00:04.15", words: [{ cut: "I I" }, "I", "want", "to", "show", "you"] },
    { at: "00:00:06.90", words: ["how", "the", { cut: "the" }, "new", "editor", "works."] },
    { at: "00:00:09.30", words: [{ cut: "So, uh," }, "let's", { keep: "start" }, "with", "the", "upload."] },
];

function SampleTranscript() {
    return (
        <figure className="tc text-[13px] leading-7">
            <div className="flex items-center justify-between border-b border-white/10 pb-3 text-[11px] tracking-[0.14em] text-panel-foreground/50 uppercase">
                <span>intro_take3.mp4</span>
                <span>4 cuts · −2.1s</span>
            </div>
            <ol className="mt-4 space-y-2">
                {sample.map(({ at, words }) => (
                    <li key={at} className="grid grid-cols-[6.5rem_1fr] gap-3">
                        <span className="text-panel-foreground/40">{at}</span>
                        <span className="font-sans text-[15px]">
                            {words.map((word, index) => (
                                <span key={index}>
                                    {typeof word === "string" ? (
                                        word
                                    ) : "cut" in word ? (
                                        <s className="bg-accent/90 px-0.5 text-[#1b1d1f] decoration-[#b5412b] decoration-2">
                                            {word.cut}
                                        </s>
                                    ) : (
                                        <span className="underline decoration-accent decoration-2 underline-offset-4">
                                            {word.keep}
                                        </span>
                                    )}{" "}
                                </span>
                            ))}
                        </span>
                    </li>
                ))}
            </ol>
            <figcaption className="mt-6 border-t border-white/10 pt-3 font-sans text-xs text-panel-foreground/55">
                Struck-out words are cut from the video. You choose which ones before it renders.
            </figcaption>
        </figure>
    );
}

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
        <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            {/* Form */}
            <main className="flex flex-col px-4 py-6 sm:px-10 lg:px-14">
                <div className="flex items-center justify-between">
                    <Logo />
                    <ThemeToggle />
                </div>

                <div className="flex w-full max-w-sm flex-1 flex-col justify-center py-12 lg:ml-[8%]">
                    <h1 className="font-wide text-[2rem] leading-tight font-bold">{title}</h1>
                    <p className="mt-2 text-[0.95rem] text-muted-foreground">{description}</p>

                    <div className="mt-8">{children}</div>

                    <p className="mt-8 text-sm text-muted-foreground">{footer}</p>
                </div>

                <p className="tc text-[11px] text-muted-foreground/70">
                    © {new Date().getFullYear()} voxmend
                </p>
            </main>

            {/* What the app does, shown rather than listed. */}
            <aside className="hidden flex-col justify-between bg-panel p-12 text-panel-foreground lg:flex xl:p-16">
                <p className="max-w-md text-[1.65rem] leading-snug font-semibold xl:text-3xl">
                    <span className="font-wide">Keep the take.</span>{" "}
                    <span className="text-panel-foreground/55">
                        Lose the stumbles, repeats and “um”s.
                    </span>
                </p>

                <div className="max-w-xl rounded-md border border-white/10 bg-white/[0.03] p-6">
                    <SampleTranscript />
                </div>

                <p className="max-w-md text-sm text-panel-foreground/55">
                    Voxmend transcribes your recording word by word, flags the
                    disfluencies, and cuts audio and video together.
                </p>
            </aside>
        </div>
    );
}
