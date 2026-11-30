import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import {
    CloudUpload,
    FileVideo2,
    LoaderCircle,
    Trash2,
    Upload,
} from "lucide-react";
import { getUploadUrl, registerVideo, uploadVideoToStorage } from "@/api/upload.api";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { ProgressBar } from "@/components/video/ProgressBar";
import { formatSize } from "@/lib/video-progress";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type Phase = "idle" | "preparing" | "uploading" | "finalizing";

const phaseLabel: Record<Exclude<Phase, "idle">, string> = {
    preparing: "Preparing upload...",
    uploading: "Uploading video...",
    finalizing: "Starting processing...",
};

const REVIEW_PREFERENCE_KEY = "voxmend-review-cuts";

function readReviewPreference(): boolean {
    try {
        return localStorage.getItem(REVIEW_PREFERENCE_KEY) !== "false";
    } catch {
        return true;
    }
}

function saveReviewPreference(value: boolean) {
    try {
        localStorage.setItem(REVIEW_PREFERENCE_KEY, String(value));
    } catch {
        // Storage can be unavailable (private mode); the choice still applies.
    }
}

const nextSteps = (reviewCuts: boolean) => [
    { title: "Upload", body: "Your file goes straight to secure storage." },
    { title: "Transcribe", body: "Speech is transcribed word by word." },
    reviewCuts
        ? { title: "Review cuts", body: "Choose which stutters to remove, and preview the result." }
        : { title: "Remove stutters", body: "Every detected stutter is cut out automatically." },
    { title: "Compare", body: "Watch the cleaned video next to the original." },
];

export default function UploadPage() {
    const navigate = useNavigate();
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const [file, setFile] = useState<File | null>(null);
    const [phase, setPhase] = useState<Phase>("idle");
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState("");
    const [isDragging, setIsDragging] = useState(false);
    const [reviewCuts, setReviewCuts] = useState(readReviewPreference);

    const busy = phase !== "idle";

    const previewUrl = useMemo(
        () => (file ? URL.createObjectURL(file) : null),
        [file]
    );

    useEffect(() => {
        return () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
        };
    }, [previewUrl]);

    // Abort an in-flight upload if the user leaves the page.
    useEffect(() => () => abortRef.current?.abort(), []);

    const selectFile = (selected: File | null) => {
        setError("");
        setProgress(0);

        if (!selected) return;

        if (!selected.type.startsWith("video/")) {
            setError("That file isn't a video. Please choose a video file such as MP4, MOV or WebM.");
            return;
        }

        setFile(selected);
    };

    const clearFile = () => {
        setFile(null);
        setProgress(0);
        setError("");
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleDrop = (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        setIsDragging(false);
        if (!busy) selectFile(event.dataTransfer.files[0] ?? null);
    };

    const handleUpload = async () => {
        if (!file || busy) return;

        const controller = new AbortController();
        abortRef.current = controller;
        setError("");
        setProgress(0);

        try {
            setPhase("preparing");
            const { presignedUrl, videoKey } = await getUploadUrl(file.type);

            setPhase("uploading");
            await uploadVideoToStorage(presignedUrl, file, setProgress, controller.signal);

            setPhase("finalizing");
            const result = await registerVideo(file, videoKey, reviewCuts);

            // Take the user straight to the live status page for this video.
            navigate(`/videos/${result.video.id}`);
        } catch (err) {
            if (axios.isCancel(err)) {
                setError("");
            } else {
                console.error("Video upload failed:", err);
                setError(getErrorMessage(err, "Video upload failed. Please try again."));
            }
            setPhase("idle");
            setProgress(0);
        } finally {
            abortRef.current = null;
        }
    };

    const uploadedBytes = file ? Math.round((file.size * progress) / 100) : 0;

    return (
        <>
            <PageHeader
                eyebrow="New video"
                title="Upload a video"
                description="Voxmend transcribes it, marks the stutters and repeated words, and renders a clean copy."
            />

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
                <Card className="p-4 sm:p-6">
                    {!file ? (
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            onDragOver={(event) => {
                                event.preventDefault();
                                setIsDragging(true);
                            }}
                            onDragLeave={() => setIsDragging(false)}
                            onDrop={handleDrop}
                            className={cn(
                                "flex w-full flex-col items-center justify-center rounded-md border-2 border-dashed px-6 py-16 text-center transition-colors focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none sm:py-20",
                                isDragging
                                    ? "border-foreground bg-mark/30"
                                    : "border-input hover:border-foreground/60 hover:bg-background"
                            )}
                        >
                            <span
                                className={cn(
                                    "flex size-14 items-center justify-center rounded-md bg-foreground text-background transition-transform",
                                    isDragging && "scale-110"
                                )}
                            >
                                <CloudUpload className="size-7" />
                            </span>
                            <p className="font-wide mt-5 text-lg font-bold">
                                {isDragging ? "Drop to select this video" : "Drag and drop a video here"}
                            </p>
                            <p className="mt-1 text-sm text-muted-foreground">
                                or <span className="font-medium underline decoration-accent decoration-2 underline-offset-4">browse your files</span>
                            </p>
                            <p className="tc mt-4 text-[11px] text-muted-foreground">
                                MP4, MOV, WebM and other video formats
                            </p>
                        </button>
                    ) : (
                        <div
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={handleDrop}
                            className="space-y-5"
                        >
                            {previewUrl && (
                                <video
                                    src={previewUrl}
                                    controls={!busy}
                                    muted
                                    playsInline
                                    className="aspect-video w-full rounded-md bg-black object-contain"
                                />
                            )}

                            <div className="flex items-center gap-3 rounded-md border bg-muted/30 p-3">
                                <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
                                    <FileVideo2 className="size-5" />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium">{file.name}</p>
                                    <p className="tc text-[11px] text-muted-foreground">
                                        {formatSize(file.size)} · {file.type}
                                    </p>
                                </div>
                                {!busy && (
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={clearFile}
                                        aria-label="Remove file"
                                        title="Remove file"
                                    >
                                        <Trash2 />
                                    </Button>
                                )}
                            </div>

                            {busy && (
                                <div className="space-y-2" aria-live="polite">
                                    <div className="flex items-center justify-between text-sm">
                                        <span className="flex items-center gap-2 font-medium">
                                            <LoaderCircle className="size-4 animate-spin" />
                                            {phaseLabel[phase]}
                                        </span>
                                        <span className="tc text-[12px] text-muted-foreground">
                                            {phase === "uploading"
                                                ? `${formatSize(uploadedBytes)} of ${formatSize(file.size)}`
                                                : ""}
                                        </span>
                                    </div>
                                    <ProgressBar
                                        value={phase === "finalizing" ? 100 : progress}
                                        status="PROCESSING"
                                        label="Upload progress"
                                    />
                                </div>
                            )}
                        </div>
                    )}

                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="video/*"
                        className="hidden"
                        onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
                    />

                    <div className="mt-5 flex items-start justify-between gap-4 rounded-md border p-4">
                        <div className="min-w-0">
                            <p id="review-cuts-label" className="text-sm font-medium">
                                Review cuts before rendering
                            </p>
                            <p id="review-cuts-hint" className="mt-0.5 text-xs text-muted-foreground">
                                {reviewCuts
                                    ? "You'll see every detected stutter in the transcript and choose which ones to remove."
                                    : "Every detected stutter is removed automatically. You can still edit the cuts afterwards."}
                            </p>
                        </div>
                        <Switch
                            checked={reviewCuts}
                            onCheckedChange={(value) => {
                                setReviewCuts(value);
                                saveReviewPreference(value);
                            }}
                            disabled={busy}
                            aria-labelledby="review-cuts-label"
                            aria-describedby="review-cuts-hint"
                        />
                    </div>

                    {error && (
                        <Alert variant="error" className="mt-5">
                            {error}
                        </Alert>
                    )}

                    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        {phase === "uploading" ? (
                            <Button
                                variant="outline"
                                size="xl"
                                onClick={() => abortRef.current?.abort()}
                            >
                                Cancel upload
                            </Button>
                        ) : (
                            file &&
                            !busy && (
                                <Button
                                    variant="outline"
                                    size="xl"
                                    onClick={() => fileInputRef.current?.click()}
                                >
                                    Choose another
                                </Button>
                            )
                        )}
                        <Button size="xl" onClick={handleUpload} disabled={!file || busy}>
                            {busy ? <LoaderCircle className="animate-spin" /> : <Upload />}
                            {busy ? "Uploading..." : "Upload and process"}
                        </Button>
                    </div>
                </Card>

                <aside className="h-fit lg:border-l lg:pl-6" aria-labelledby="next-heading">
                    <h2
                        id="next-heading"
                        className="tc text-[11px] tracking-[0.14em] text-muted-foreground uppercase"
                    >
                        What happens next
                    </h2>
                    <ol className="mt-4 space-y-5">
                        {nextSteps(reviewCuts).map(({ title, body }, index) => (
                            <li key={title} className="grid grid-cols-[2rem_1fr] gap-2">
                                <span className="tc pt-px text-sm text-muted-foreground">
                                    {String(index + 1).padStart(2, "0")}
                                </span>
                                <div>
                                    <p className="text-sm font-semibold">{title}</p>
                                    <p className="mt-0.5 text-[13px] text-muted-foreground">{body}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                    <p className="mt-6 border-t pt-4 text-[13px] text-muted-foreground">
                        Progress shows up live once the upload finishes. You can close the
                        tab; processing carries on without you.
                    </p>
                </aside>
            </div>
        </>
    );
}
