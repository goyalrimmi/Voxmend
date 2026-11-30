import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "@/context/AuthContext";
import type {
    SubscribeResponse,
    VideoProgressEvent,
} from "@/lib/video-progress";

const SOCKET_URL =
    import.meta.env.VITE_SOCKET_URL ?? "http://localhost:5000";

const SUBSCRIBE_TIMEOUT_MS = 10_000;

type Handlers = {
    /** Runs on the first connect and on every reconnect, e.g. to resync state. */
    onConnect?: () => void;
    onProgress?: (event: VideoProgressEvent) => void;
};

export type ConnectionState = "connecting" | "connected" | "reconnecting";

/**
 * One authenticated Socket.IO connection for the component's lifetime.
 * The server automatically puts the socket in the user's room, so
 * `onProgress` receives events for every video the user owns.
 */
export function useVideoSocket(handlers: Handlers) {
    const { token } = useAuth();
    const socketRef = useRef<Socket | null>(null);
    const handlersRef = useRef(handlers);
    const [connectionState, setConnectionState] =
        useState<ConnectionState>("connecting");
    const [connectionError, setConnectionError] = useState("");

    useEffect(() => {
        handlersRef.current = handlers;
    });

    useEffect(() => {
        if (!token) return;

        const socket = io(SOCKET_URL, {
            auth: { token },
            transports: ["websocket", "polling"],
            reconnection: true,
        });

        socketRef.current = socket;

        socket.on("connect", () => {
            setConnectionState("connected");
            setConnectionError("");
            handlersRef.current.onConnect?.();
        });

        socket.on("connect_error", (err) => {
            setConnectionState("reconnecting");
            setConnectionError(err.message);
        });

        socket.on("disconnect", () => {
            setConnectionState("reconnecting");
        });

        socket.on("video:progress", (event: VideoProgressEvent) => {
            handlersRef.current.onProgress?.(event);
        });

        return () => {
            socket.removeAllListeners();
            socket.disconnect();
            socketRef.current = null;
        };
    }, [token]);

    /** Join a single video's room and get its current state back. */
    const subscribe = useCallback(
        async (videoId: string): Promise<SubscribeResponse> => {
            const socket = socketRef.current;

            if (!socket?.connected) {
                return { success: false, message: "Not connected" };
            }

            try {
                return await socket
                    .timeout(SUBSCRIBE_TIMEOUT_MS)
                    .emitWithAck("video:subscribe", videoId);
            } catch {
                return { success: false, message: "Subscription timed out" };
            }
        },
        []
    );

    const unsubscribe = useCallback((videoId: string) => {
        socketRef.current?.emit("video:unsubscribe", videoId);
    }, []);

    return { connectionState, connectionError, subscribe, unsubscribe };
}
