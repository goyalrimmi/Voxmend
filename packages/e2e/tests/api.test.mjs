// Backend end to end: REST API, S3 uploads, the video worker and Socket.IO,
// against the running app. See ../README.md.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_VIDEO, WEB_URL } from "../lib/config.mjs";
import {
    assertAppIsUp,
    call,
    cleanupTestUsers,
    createUser,
    probeDuration,
    testEmail,
    uploadToStorage,
} from "../lib/api.mjs";
import { connectionError, connectSocket } from "../lib/socket.mjs";
import { flow } from "../lib/steps.mjs";

const videoBytes = readFileSync(FIXTURE_VIDEO);
const fixtureDuration = probeDuration(FIXTURE_VIDEO);
const workDir = mkdtempSync(join(tmpdir(), "voxmend-e2e-"));

/** Owns the videos under test. */
let alice;
/** A second user who must never see alice's videos. */
let bob;
/** alice's live connection, recording progress events. */
let live;

before(async () => {
    await assertAppIsUp();
    alice = await createUser("alice");
    bob = await createUser("bob");
    assert.ok(alice.token && bob.token, "could not create the test users");
    live = await connectSocket(alice.token);
});

after(async () => {
    live?.close();
    await cleanupTestUsers();
    rmSync(workDir, { recursive: true, force: true });
});

const registration = (storageKey, overrides = {}) => ({
    fileName: "stutter.mp4",
    storageKey,
    contentType: "video/mp4",
    size: videoBytes.length,
    ...overrides,
});

describe("health", () => {
    it("reports every dependency up and a connected worker", async () => {
        const { status, json } = await call("GET", "/api/health");
        assert.equal(status, 200);
        assert.equal(json.status, "ok");
        for (const name of ["database", "redis", "storage", "queue"]) {
            assert.equal(json.checks[name].status, "up", `${name} is down`);
        }
        assert.ok(json.checks.queue.workers >= 1);
    });
});

describe("auth", () => {
    it("registers without exposing the password hash", () => {
        assert.equal(alice.register.status, 201);
        assert.ok(!JSON.stringify(alice.register.json).includes("passwordHash"));
    });

    it("logs in and returns a token", () => {
        assert.equal(alice.login.status, 200);
        assert.equal(typeof alice.token, "string");
    });

    it("rejects a duplicate email", async () => {
        const { status } = await call("POST", "/api/auth/register", {
            body: { name: "dup", email: alice.email, password: alice.password },
        });
        assert.ok(status >= 400 && status < 500, `got ${status}`);
    });

    it("rejects missing or invalid fields", async () => {
        const { status } = await call("POST", "/api/auth/register", { body: { email: "not-an-email" } });
        assert.equal(status, 400);
    });

    it("rejects a wrong password and an unknown email with 401", async () => {
        const wrong = await call("POST", "/api/auth/login", { body: { email: alice.email, password: "wrong-password" } });
        const unknown = await call("POST", "/api/auth/login", { body: { email: testEmail("nobody"), password: "x" } });
        assert.equal(wrong.status, 401);
        assert.equal(unknown.status, 401);
    });

    it("returns the signed-in user from /me", async () => {
        const { status, json } = await call("GET", "/api/auth/me", { token: alice.token });
        assert.equal(status, 200);
        assert.equal(json.user.email, alice.email);
    });

    it("rejects missing, forged and non-Bearer tokens", async () => {
        assert.equal((await call("GET", "/api/auth/me")).status, 401);
        assert.equal((await call("GET", "/api/auth/me", { token: "a.b.c" })).status, 401);
        assert.equal(
            (await call("GET", "/api/auth/me", { headers: { Authorization: `Basic ${alice.token}` } })).status,
            401
        );
        assert.equal((await call("GET", "/api/videos")).status, 401);
    });
});

describe("upload", () => {
    it("requires sign-in and a video content type", async () => {
        assert.equal((await call("POST", "/api/upload-url", { body: { contentType: "video/mp4" } })).status, 401);
        assert.equal(
            (await call("POST", "/api/upload-url", { token: alice.token, body: { contentType: "image/png" } })).status,
            400
        );
    });

    it("issues a presigned URL scoped to the user", async () => {
        const { status, json } = await call("POST", "/api/upload-url", {
            token: alice.token,
            body: { contentType: "video/mp4" },
        });
        assert.equal(status, 200);
        assert.ok(json.presignedUrl);
        assert.ok(json.videoKey.startsWith(`videos/${alice.id}/`));
    });

    it("lets the web app upload straight to the bucket (CORS preflight)", async () => {
        const { presignedUrl } = (
            await call("POST", "/api/upload-url", { token: alice.token, body: { contentType: "video/mp4" } })
        ).json;
        const res = await fetch(presignedUrl, {
            method: "OPTIONS",
            headers: {
                Origin: WEB_URL,
                "Access-Control-Request-Method": "PUT",
                "Access-Control-Request-Headers": "content-type",
            },
        });
        const allowed = res.headers.get("access-control-allow-origin");
        assert.ok(res.ok, `preflight HTTP ${res.status}`);
        assert.ok(allowed === WEB_URL || allowed === "*", `Access-Control-Allow-Origin: ${allowed}`);
    });
});

describe("video registration", () => {
    let storageKey;

    before(async () => {
        storageKey = (await uploadToStorage(alice.token, videoBytes)).videoKey;
    });

    it("rejects a size that doesn't match the upload", async () => {
        const body = registration(storageKey, { size: videoBytes.length + 1 });
        assert.equal((await call("POST", "/api/videos", { token: alice.token, body })).status, 400);
    });

    it("rejects an object that was never uploaded", async () => {
        const body = registration(`videos/${alice.id}/does-not-exist`);
        assert.equal((await call("POST", "/api/videos", { token: alice.token, body })).status, 404);
    });

    it("rejects another user's storage key", async () => {
        assert.equal((await call("POST", "/api/videos", { token: bob.token, body: registration(storageKey) })).status, 403);
    });

    it("rejects invalid fields", async () => {
        for (const overrides of [{ reviewCuts: "yes" }, { contentType: "text/plain" }, { fileName: "  " }]) {
            const body = registration(storageKey, overrides);
            assert.equal(
                (await call("POST", "/api/videos", { token: alice.token, body })).status,
                400,
                JSON.stringify(overrides)
            );
        }
    });
});

describe("socket.io", () => {
    it("rejects connections without a valid token", async () => {
        assert.equal(await connectionError({}), "Authentication required");
        assert.equal(await connectionError({ token: "a.b.c" }), "Invalid or expired token");
    });
});

describe("video lifecycle: analyse, review, render, delete", () => {
    const step = flow();
    let videoId;
    let analysis;
    let urls;

    step("registers the upload and queues processing", async () => {
        const { videoKey } = await uploadToStorage(alice.token, videoBytes);
        const from = live.mark();
        const { status, json } = await call("POST", "/api/videos", {
            token: alice.token,
            body: registration(videoKey, { reviewCuts: true }),
        });
        assert.equal(status, 201);
        assert.ok(json.jobId);
        videoId = json.video.id;

        const queued = await live.waitForStatus(videoId, ["PENDING", "PROCESSING", "REVIEW"], from, 10_000);
        assert.ok(queued, "no progress event after registering");
    });

    step("lets only the owner subscribe to its progress", async () => {
        const own = await live.request("video:subscribe", videoId);
        assert.equal(own.success, true);
        assert.equal(own.video.id, videoId);

        const intruder = await connectSocket(bob.token);
        try {
            const reply = await intruder.request("video:subscribe", videoId);
            assert.equal(reply.success, false);
        } finally {
            intruder.close();
        }
    });

    step("analyses the video and stops for review", async () => {
        const done = await live.waitForStatus(videoId, ["REVIEW", "COMPLETED", "FAILED"]);
        assert.equal(done.status, "REVIEW", done.message);
    });

    step("streams the pipeline steps in order, without leaking user IDs", () => {
        const mine = live.events.filter((event) => event.videoId === videoId);
        const steps = [...new Set(mine.map((event) => event.step))];
        for (const expected of ["downloading_video", "extracting_audio", "transcribing", "review"]) {
            assert.ok(steps.includes(expected), `missing step ${expected}; saw ${steps.join(" -> ")}`);
        }
        const progress = mine.map((event) => event.progress);
        assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]), `progress went backwards: ${progress}`);
        assert.ok(mine.every((event) => !("userId" in event)));
    });

    step("returns the transcript and the detected cuts", async () => {
        const { status, json } = await call("GET", `/api/videos/${videoId}/analysis`, { token: alice.token });
        assert.equal(status, 200);
        analysis = json;
        const transcript = json.words.map((word) => word.text).join(" ");
        assert.match(transcript, /video editing/i);
        assert.ok(json.cuts.length > 0, `no cuts detected in: ${transcript}`);
        assert.ok(json.cuts.some((cut) => cut.kind === "filler"), "the fixture's 'um'/'uh' were not detected");
        assert.equal(typeof json.originalUrl, "string");
    });

    step("hides the video from other users", async () => {
        const list = await call("GET", "/api/videos", { token: bob.token });
        assert.ok(!list.json.videos.some((video) => video.id === videoId));
        for (const path of [`/api/videos/${videoId}`, `/api/videos/${videoId}/analysis`, `/api/videos/${videoId}/playback`]) {
            assert.equal((await call("GET", path, { token: bob.token })).status, 404, path);
        }
        const render = await call("POST", `/api/videos/${videoId}/render`, { token: bob.token, body: { cutIds: [] } });
        assert.equal(render.status, 404);
        assert.equal((await call("DELETE", `/api/videos/${videoId}`, { token: bob.token })).status, 404);
    });

    step("has no playback before rendering", async () => {
        assert.equal((await call("GET", `/api/videos/${videoId}/playback`, { token: alice.token })).status, 404);
    });

    step("validates the cuts to render", async () => {
        const path = `/api/videos/${videoId}/render`;
        assert.equal((await call("POST", path, { token: alice.token, body: { cutIds: ["nope"] } })).status, 400);
        assert.equal((await call("POST", path, { token: alice.token, body: { cutIds: "x" } })).status, 400);
    });

    step("renders with every cut applied, and refuses a double submit", async () => {
        const cutIds = analysis.cuts.map((cut) => cut.id);
        const from = live.mark();
        const path = `/api/videos/${videoId}/render`;

        const first = await call("POST", path, { token: alice.token, body: { cutIds } });
        assert.equal(first.status, 202);
        assert.equal(first.json.cutsApplied, cutIds.length);
        assert.equal((await call("POST", path, { token: alice.token, body: { cutIds } })).status, 409);

        const done = await live.waitForStatus(videoId, ["COMPLETED", "FAILED"], from);
        assert.equal(done.status, "COMPLETED", done.message);
        assert.equal(typeof done.result?.playbackUrl, "string", "COMPLETED event has no playback URL");
    });

    step("serves a valid, shorter video", async () => {
        const { status, json } = await call("GET", `/api/videos/${videoId}/playback`, { token: alice.token });
        assert.equal(status, 200);
        urls = json;

        const file = join(workDir, "processed.mp4");
        writeFileSync(file, Buffer.from(await (await fetch(json.playbackUrl)).arrayBuffer()));
        const duration = probeDuration(file);
        assert.ok(duration > 1 && duration < fixtureDuration, `${fixtureDuration}s -> ${duration}s`);

        const video = (await call("GET", `/api/videos/${videoId}`, { token: alice.token })).json.video;
        assert.equal(video.status, "COMPLETED");
        assert.equal(video.stuttersRemoved, analysis.cuts.length);
        assert.ok(video.duration > 0 && video.processedDuration > 0);
    });

    step("re-renders with no cuts at full length", async () => {
        const from = live.mark();
        const { status } = await call("POST", `/api/videos/${videoId}/render`, {
            token: alice.token,
            body: { cutIds: [] },
        });
        assert.equal(status, 202);

        const done = await live.waitForStatus(videoId, ["COMPLETED", "FAILED"], from);
        assert.equal(done.status, "COMPLETED", done.message);
        const video = (await call("GET", `/api/videos/${videoId}`, { token: alice.token })).json.video;
        assert.ok(Math.abs(video.processedDuration - fixtureDuration) < 0.5, `${video.processedDuration}s`);
        urls = (await call("GET", `/api/videos/${videoId}/playback`, { token: alice.token })).json;
    });

    step("deletes the video and its files", async () => {
        assert.equal((await call("DELETE", `/api/videos/${videoId}`, { token: alice.token })).status, 200);
        assert.equal((await call("GET", `/api/videos/${videoId}`, { token: alice.token })).status, 404);
        assert.equal((await call("DELETE", `/api/videos/${videoId}`, { token: alice.token })).status, 404);
        assert.equal((await fetch(urls.originalUrl)).status, 404, "original still in storage");
        assert.equal((await fetch(urls.playbackUrl)).status, 404, "processed video still in storage");
    });
});

describe("processing without review (reviewCuts: false)", () => {
    it("goes straight to COMPLETED", async () => {
        const { videoKey } = await uploadToStorage(alice.token, videoBytes);
        const from = live.mark();
        const { json } = await call("POST", "/api/videos", {
            token: alice.token,
            body: registration(videoKey, { reviewCuts: false }),
        });

        const done = await live.waitForStatus(json.video.id, ["REVIEW", "COMPLETED", "FAILED"], from);
        assert.equal(done.status, "COMPLETED", done.message);
    });
});

describe("failure handling", () => {
    it("retries a corrupt upload, then marks it FAILED", async () => {
        const junk = randomBytes(50_000);
        const { videoKey } = await uploadToStorage(alice.token, junk);
        const from = live.mark();
        const { status, json } = await call("POST", "/api/videos", {
            token: alice.token,
            body: registration(videoKey, { fileName: "corrupt.mp4", size: junk.length }),
        });
        assert.equal(status, 201);

        const done = await live.waitForStatus(json.video.id, ["REVIEW", "COMPLETED", "FAILED"], from);
        assert.equal(done.status, "FAILED");

        const retries = live.events
            .slice(from)
            .filter((event) => event.videoId === json.video.id && event.step === "retrying");
        assert.ok(retries.length >= 1, "the job was not retried before failing");

        const health = await call("GET", "/api/health");
        assert.equal(health.status, 200, "one failed video must not make the app unhealthy");
    });
});
