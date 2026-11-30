import { useEffect, useRef, useState, type RefObject } from "react";

/** How often the reported time updates while playing (state updates). */
const STATE_INTERVAL_MS = 80;

/**
 * Track a media element's current time smoothly while it plays.
 *
 * `onFrame` runs on every animation frame during playback with the live
 * time, for work that must be precise (like skipping over cuts); the
 * returned `currentTime` is throttled for rendering.
 */
export function usePlaybackClock(
    mediaRef: RefObject<HTMLMediaElement | null>,
    onFrame?: (media: HTMLMediaElement) => void
) {
    const [currentTime, setCurrentTime] = useState(0);
    const [playing, setPlaying] = useState(false);
    const onFrameRef = useRef(onFrame);

    useEffect(() => {
        onFrameRef.current = onFrame;
    });

    useEffect(() => {
        const media = mediaRef.current;
        if (!media) return;

        let frame = 0;
        let lastState = 0;

        const tick = (now: number) => {
            onFrameRef.current?.(media);

            if (now - lastState >= STATE_INTERVAL_MS) {
                lastState = now;
                setCurrentTime(media.currentTime);
            }

            frame = requestAnimationFrame(tick);
        };

        const onPlay = () => {
            setPlaying(true);
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(tick);
        };

        const onStop = () => {
            setPlaying(false);
            cancelAnimationFrame(frame);
            setCurrentTime(media.currentTime);
        };

        const onSeek = () => setCurrentTime(media.currentTime);

        media.addEventListener("play", onPlay);
        media.addEventListener("pause", onStop);
        media.addEventListener("ended", onStop);
        media.addEventListener("seeked", onSeek);
        media.addEventListener("timeupdate", onSeek);

        return () => {
            cancelAnimationFrame(frame);
            media.removeEventListener("play", onPlay);
            media.removeEventListener("pause", onStop);
            media.removeEventListener("ended", onStop);
            media.removeEventListener("seeked", onSeek);
            media.removeEventListener("timeupdate", onSeek);
        };
    }, [mediaRef]);

    return { currentTime, playing };
}
