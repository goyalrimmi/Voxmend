import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Trash2 } from "lucide-react";
import { deleteVideo, type Video } from "@/api/video.api";
import { getErrorMessage } from "@/lib/errors";
import { isInProgress } from "@/lib/video-progress";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";

/**
 * Confirmation dialog for permanently deleting a video. Render it with a
 * video to open it and `null` to close it.
 */
export function DeleteVideoDialog({
    video,
    onClose,
    onDeleted,
}: {
    video: Pick<Video, "id" | "fileName" | "status"> | null;
    onClose: () => void;
    onDeleted: (videoId: string) => void;
}) {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState("");
    const open = video !== null;

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);

    const close = () => {
        if (deleting) return;
        setError("");
        onClose();
    };

    const confirm = async () => {
        if (!video) return;

        setDeleting(true);
        setError("");

        try {
            await deleteVideo(video.id);
            setDeleting(false);
            onDeleted(video.id);
        } catch (err) {
            setDeleting(false);
            setError(getErrorMessage(err, "Could not delete the video. Please try again."));
        }
    };

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby="delete-video-title"
            aria-describedby="delete-video-description"
            onCancel={(event) => {
                // Esc: keep the dialog open while the request is running.
                event.preventDefault();
                close();
            }}
            onClick={(event) => {
                // Clicking the backdrop (outside the panel) closes it.
                if (event.target === event.currentTarget) close();
            }}
            className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
        >
            {video && (
                <div className="p-6">
                    <div className="flex items-start gap-4">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                            <Trash2 className="size-5" />
                        </span>
                        <div className="min-w-0">
                            <h2 id="delete-video-title" className="text-lg font-semibold tracking-tight">
                                Delete this video?
                            </h2>
                            <p
                                id="delete-video-description"
                                className="mt-1.5 text-sm text-muted-foreground"
                            >
                                <span className="font-medium break-all text-foreground">
                                    {video.fileName}
                                </span>{" "}
                                and its processed version will be permanently deleted.
                                {isInProgress(video.status) && " Processing will be stopped."}{" "}
                                This can't be undone.
                            </p>
                        </div>
                    </div>

                    {error && (
                        <Alert variant="error" className="mt-4">
                            {error}
                        </Alert>
                    )}

                    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button variant="outline" size="xl" onClick={close} disabled={deleting} autoFocus>
                            Cancel
                        </Button>
                        <Button
                            size="xl"
                            onClick={confirm}
                            disabled={deleting}
                            className="bg-destructive text-white hover:bg-destructive/85"
                        >
                            {deleting ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                            {deleting ? "Deleting..." : "Delete video"}
                        </Button>
                    </div>
                </div>
            )}
        </dialog>
    );
}
