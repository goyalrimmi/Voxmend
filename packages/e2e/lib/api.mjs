import { execFileSync } from "node:child_process";
import { API_URL, RUN_ID } from "./config.mjs";

/** JSON request to the API. Never throws on HTTP errors; check `status`. */
export async function call(method, path, { token, body, headers = {} } = {}) {
    const res = await fetch(API_URL + path, {
        method,
        headers: {
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    let json = null;
    try {
        json = await res.json();
    } catch {
        // Empty or non-JSON body.
    }
    return { status: res.status, json };
}

/** Accounts created by this run, removed by cleanupTestUsers(). */
const createdUsers = [];

export function testEmail(tag) {
    return `e2e-${RUN_ID}-${tag}@example.test`;
}

/** Remember an account (e.g. one registered through the UI) for cleanup. */
export function trackUser(email, password) {
    createdUsers.push({ email, password });
}

/** Registers and logs in a fresh user. */
export async function createUser(tag) {
    const email = testEmail(tag);
    const password = "Sup3r-secret!";
    const name = `E2E ${tag}`;

    const register = await call("POST", "/api/auth/register", { body: { name, email, password } });
    if (register.status === 201) trackUser(email, password);

    const login = await call("POST", "/api/auth/login", { body: { email, password } });

    return { email, password, name, register, login, token: login.json?.token, id: login.json?.user?.id };
}

/** Gets a presigned URL and uploads `bytes` straight to the bucket, as the browser does. */
export async function uploadToStorage(token, bytes, contentType = "video/mp4") {
    const upload = await call("POST", "/api/upload-url", { token, body: { contentType } });
    if (upload.status !== 200) throw new Error(`upload URL failed: HTTP ${upload.status}`);

    const put = await fetch(upload.json.presignedUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: bytes,
    });
    if (!put.ok) throw new Error(`upload to storage failed: HTTP ${put.status}`);

    return upload.json;
}

/** Duration in seconds of a media file, via ffprobe. */
export function probeDuration(path) {
    const out = execFileSync("ffprobe", [
        "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path,
    ]);
    return Number.parseFloat(out.toString());
}

/**
 * Deletes everything this run created: each test user's videos through the
 * API (which also removes them from storage and the queue), then the users
 * themselves straight from the database, since the API has no endpoint for it.
 */
export async function cleanupTestUsers() {
    for (const { email, password } of createdUsers.splice(0)) {
        const login = await call("POST", "/api/auth/login", { body: { email, password } });
        const token = login.json?.token;
        if (!token) continue;

        const list = await call("GET", "/api/videos", { token });
        for (const video of list.json?.videos ?? []) {
            await call("DELETE", `/api/videos/${video.id}`, { token });
        }
    }

    if (!process.env.DATABASE_URL) {
        console.warn(
            `DATABASE_URL is not set, so test users e2e-${RUN_ID}-*@example.test were left in the database.`
        );
        return;
    }

    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
        await client.query(`DELETE FROM "User" WHERE email LIKE $1`, [`e2e-${RUN_ID}-%@example.test`]);
    } finally {
        await client.end();
    }
}

/** Fails fast, with instructions, when the app isn't running. */
export async function assertAppIsUp() {
    let health;
    try {
        health = await call("GET", "/api/health");
    } catch (error) {
        throw new Error(
            `Cannot reach the API at ${API_URL} (${error.cause?.code ?? error.message}). ` +
                "Start the app first: docker compose -f apps/backend/docker-compose.yml up -d && pnpm dev"
        );
    }

    if (health.status !== 200) {
        throw new Error(
            `The API is up but unhealthy (HTTP ${health.status}): ${JSON.stringify(health.json?.checks)}`
        );
    }

    if (!(health.json?.checks?.queue?.workers >= 1)) {
        throw new Error("No video worker is connected. Start it with pnpm dev (runs dev:worker too).");
    }
}
