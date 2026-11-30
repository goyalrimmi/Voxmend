import axios from "axios";

/** Best human-readable message from an API error. */
export function getErrorMessage(error: unknown, fallback: string): string {
    if (axios.isAxiosError(error)) {
        if (!error.response) {
            return "Can't reach the server. Check your connection and try again.";
        }

        const message = (error.response.data as { message?: unknown } | undefined)
            ?.message;

        if (typeof message === "string" && message.trim()) return message;
    }

    return fallback;
}
