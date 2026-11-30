import { useCallback, useEffect, useState } from "react";
import { getVideoAnalysis, type VideoAnalysis } from "@/api/video.api";
import { getErrorMessage } from "@/lib/errors";

type State = {
    key: string;
    analysis: VideoAnalysis | null;
    error: string;
};

/**
 * Load the transcript and cuts for a video. `key` identifies the version to
 * load: whenever it changes (e.g. after a re-render) the data is fetched
 * again. Pass `null` to skip loading.
 */
export function useVideoAnalysis(videoId: string, key: string | null) {
    const [state, setState] = useState<State | null>(null);
    const [attempt, setAttempt] = useState(0);
    const requestKey = key === null ? null : `${key}#${attempt}`;

    useEffect(() => {
        if (requestKey === null) return;

        let cancelled = false;

        getVideoAnalysis(videoId)
            .then((analysis) => {
                if (!cancelled) setState({ key: requestKey, analysis, error: "" });
            })
            .catch((error: unknown) => {
                if (cancelled) return;

                setState({
                    key: requestKey,
                    analysis: null,
                    error: getErrorMessage(error, "Could not load the transcript."),
                });
            });

        return () => {
            cancelled = true;
        };
    }, [videoId, requestKey]);

    const retry = useCallback(() => setAttempt((value) => value + 1), []);

    const current = state?.key === requestKey ? state : null;

    return {
        analysis: current?.analysis ?? null,
        loading: requestKey !== null && !current,
        error: current?.error ?? "",
        retry,
    };
}
