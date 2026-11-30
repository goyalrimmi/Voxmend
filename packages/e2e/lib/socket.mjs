import { io } from "socket.io-client";
import { API_URL, PROCESSING_TIMEOUT_MS } from "./config.mjs";

/** Opens an authenticated Socket.IO connection and records every progress event. */
export async function connectSocket(token) {
    const socket = io(API_URL, {
        auth: token ? { token } : {},
        transports: ["websocket"],
        reconnection: false,
    });

    await new Promise((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("connect_error", reject);
    });

    const events = [];
    socket.on("video:progress", (event) => events.push(event));

    return {
        socket,
        events,

        /** Position in the event log; pass to waitForStatus to ignore older events. */
        mark: () => events.length,

        /** Resolves with the first event after `from` for this video in one of `statuses`. */
        waitForStatus(videoId, statuses, from = 0, timeoutMs = PROCESSING_TIMEOUT_MS) {
            const matches = (event) => event.videoId === videoId && statuses.includes(event.status);

            const earlier = events.slice(from).find(matches);
            if (earlier) return Promise.resolve(earlier);

            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    socket.off("video:progress", listener);
                    reject(new Error(`no ${statuses.join("/")} event for video ${videoId} within ${timeoutMs / 1000}s`));
                }, timeoutMs);

                const listener = (event) => {
                    if (!matches(event)) return;
                    clearTimeout(timer);
                    socket.off("video:progress", listener);
                    resolve(event);
                };
                socket.on("video:progress", listener);
            });
        },

        /** Emits with an acknowledgement and resolves with the reply. */
        request: (event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve)),

        close: () => socket.close(),
    };
}

/** Tries to connect without a usable token; resolves with the rejection message. */
export function connectionError(auth) {
    const socket = io(API_URL, { auth, transports: ["websocket"], reconnection: false });

    return new Promise((resolve) => {
        const finish = (result) => {
            socket.close();
            resolve(result);
        };
        socket.once("connect_error", (error) => finish(error.message));
        socket.once("connect", () => finish(null));
        setTimeout(() => finish("timeout"), 5000);
    });
}
