// Frontend end to end: drives the real web app in Firefox (WebDriver BiDi)
// through sign-up, upload, live processing, cut review, render, delete and
// sign-out. See ../README.md.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { ARTIFACTS_DIR, FIXTURE_VIDEO, HEADLESS, WEB_URL } from "../lib/config.mjs";
import { assertAppIsUp, cleanupTestUsers, testEmail, trackUser } from "../lib/api.mjs";
import { flow } from "../lib/steps.mjs";

const FIXTURE_NAME = "stutter.mp4";

function findFirefox() {
    if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
    try {
        return execFileSync("which", ["firefox"]).toString().trim();
    } catch {
        const known = [
            "/usr/bin/firefox",
            "/Applications/Firefox.app/Contents/MacOS/firefox",
            "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
        ];
        return known.find((path) => existsSync(path)) ?? null;
    }
}

let browser;
let page;
const consoleErrors = [];
const failedApiCalls = [];

before(async () => {
    await assertAppIsUp();

    const executablePath = findFirefox();
    assert.ok(executablePath, "Firefox not found. Install it, or set FIREFOX_PATH to its executable.");

    browser = await puppeteer.launch({
        browser: "firefox",
        executablePath,
        headless: HEADLESS,
        protocol: "webDriverBiDi",
    });
    page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 1000 });

    page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    page.on("response", (response) => {
        const url = response.url();
        const isApi = url.includes("/api/");
        if (response.status() >= 500 || (isApi && response.status() >= 400 && !url.endsWith("/auth/login"))) {
            failedApiCalls.push(`${response.status()} ${response.request().method()} ${url}`);
        }
    });
});

after(async () => {
    await browser?.close();
    await cleanupTestUsers();
});

// --- Helpers -------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const currentPath = () => new URL(page.url()).pathname;
const pageText = () => page.evaluate(() => document.body.innerText);

async function waitUntil(condition, description, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            if (await condition()) return;
        } catch {
            // The page may be navigating; try again.
        }
        await sleep(250);
    }
    throw new Error(`timed out after ${timeoutMs / 1000}s waiting for ${description}`);
}

const waitForText = (text, timeoutMs) =>
    waitUntil(async () => (await pageText()).includes(text), `text "${text}"`, timeoutMs);

const waitForPath = (pattern, timeoutMs) =>
    waitUntil(async () => pattern.test(currentPath()), `URL path ${pattern}`, timeoutMs);

/** Clicks the first visible, enabled control whose text or aria-label contains `label`. */
async function click(label) {
    const clicked = await page.evaluate((label) => {
        const controls = [...document.querySelectorAll("button, a, [role=button], [role=radio]")];
        const control = controls.find((element) => {
            const text = `${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""}`;
            return text.includes(label) && element.offsetParent !== null && !element.disabled;
        });
        control?.click();
        return Boolean(control);
    }, label);
    assert.ok(clicked, `no clickable control labelled "${label}"`);
}

/** Types into the input whose <label> starts with `label`. */
async function fill(label, value) {
    const id = await page.evaluate((label) => {
        const element = [...document.querySelectorAll("label")].find((l) => l.textContent.trim().startsWith(label));
        return element?.htmlFor || null;
    }, label);
    assert.ok(id, `no form field labelled "${label}"`);
    await page.type(`[id="${id}"]`, value);
}

/** Like flow(), plus a screenshot in artifacts/ when a step fails. */
function browserFlow() {
    const step = flow();
    return (name, fn, options) =>
        step(
            name,
            async (t) => {
                try {
                    await fn(t);
                } catch (error) {
                    mkdirSync(ARTIFACTS_DIR, { recursive: true });
                    const file = join(ARTIFACTS_DIR, `ui-${name.replace(/\W+/g, "-")}.png`);
                    await page.screenshot({ path: file }).catch(() => {});
                    error.message += `\n  screenshot: ${file}`;
                    throw error;
                }
            },
            options
        );
}

// --- Tests -----------------------------------------------------------------------

const email = testEmail("ui");
const password = "Sup3r-secret!";
const name = "E2E UI Tester";

describe("signed out", () => {
    it("sends / to the login page", async () => {
        await page.goto(`${WEB_URL}/`);
        await waitForPath(/^\/login$/);
    });

    it("protects app pages", async () => {
        await page.goto(`${WEB_URL}/upload`);
        await waitForPath(/^\/login$/);
    });

    it("shows a not-found page for unknown routes", async () => {
        await page.goto(`${WEB_URL}/definitely-not-a-page`);
        await waitUntil(async () => /not found|404/i.test(await pageText()), "a not-found message", 5000);
    });

    it("shows an error for wrong credentials", async () => {
        await page.goto(`${WEB_URL}/login`);
        await waitForText("Sign in");
        await fill("Email", testEmail("nobody"));
        await fill("Password", "wrong-password");
        await click("Sign in");
        await waitUntil(async () => /invalid|incorrect|not found|wrong/i.test(await pageText()), "a login error", 8000);
        assert.equal(currentPath(), "/login");
    });

    it("blocks sign-up when the passwords don't match", async () => {
        await page.goto(`${WEB_URL}/register`);
        await waitForText("Create account");
        await fill("Name", name);
        await fill("Email", email);
        await fill("Password", password);
        await fill("Confirm password", "something-else");
        await click("Create account");
        await sleep(800);
        assert.equal(currentPath(), "/register");
    });

    it("has no horizontal scroll at phone width", async () => {
        await page.setViewport({ width: 390, height: 844 });
        try {
            await page.goto(`${WEB_URL}/login`);
            await waitForText("Sign in");
            const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
            assert.equal(overflows, false);
        } finally {
            await page.setViewport({ width: 1400, height: 1000 });
        }
    });
});

describe("user journey: sign up, upload, review, render, delete, sign out", () => {
    const step = browserFlow();
    let videoPageUrl;

    step("signs up and lands on the dashboard", async () => {
        await page.goto(`${WEB_URL}/register`);
        await waitForText("Create account");
        await fill("Name", name);
        await fill("Email", email);
        await fill("Password", password);
        await fill("Confirm password", password);
        await click("Create account");
        trackUser(email, password);

        await waitForPath(/^\/(dashboard|login)$/);
        if (currentPath() === "/login") {
            await fill("Email", email);
            await fill("Password", password);
            await click("Sign in");
        }
        await waitForPath(/^\/dashboard$/);
        await waitForText(name);
    });

    step("keeps a signed-in user off the login page", async () => {
        await page.goto(`${WEB_URL}/login`);
        await waitForPath(/^\/dashboard$/);
    });

    step("uploads a video and opens its page", async () => {
        await click("Upload");
        await waitForPath(/^\/upload$/);
        const input = await page.waitForSelector('input[type="file"]');
        await input.uploadFile(FIXTURE_VIDEO);
        await waitForText(FIXTURE_NAME, 5000);
        await click("Upload and process");
        await waitForPath(/^\/videos\/[\w-]+$/, 30_000);
        videoPageUrl = page.url();
    });

    step("shows live progress until the cut review is ready", async () => {
        // Arrives over Socket.IO; the page is never reloaded.
        await waitForText("Apply", 120_000);
        assert.match(await pageText(), /video editing/i, "transcript not shown");
    });

    step("renders the chosen cuts and shows the before/after comparison", async () => {
        await click("Apply");
        await waitForText("Edit cuts", 120_000);
        await waitUntil(
            () => page.$$eval("video", (videos) => videos.some((video) => video.readyState >= 1)),
            "the processed video to load from storage",
            15_000
        );
    });

    step("restores the finished state after a reload", async () => {
        await page.reload();
        await waitForText("Edit cuts");
    });

    step("lists the video on the dashboard", async () => {
        await page.goto(`${WEB_URL}/dashboard`);
        await waitForText(FIXTURE_NAME, 10_000);
    });

    step("switches to the dark theme and back", async () => {
        await click("Dark");
        await waitUntil(
            () => page.evaluate(() => document.documentElement.classList.contains("dark")),
            "the dark class on <html>",
            3000
        );
        await click("Light");
    });

    step("deletes the video after confirmation", async () => {
        await click(`Delete ${FIXTURE_NAME}`);
        await waitForText("Delete video", 5000);
        await click("Delete video");
        await waitUntil(async () => /Deleted/.test(await pageText()), "the deleted message", 10_000);

        await page.goto(videoPageUrl);
        await sleep(1500);
        assert.ok(!(await pageText()).includes("Edit cuts"), "deleted video still shows on its page");
    });

    step("signs out and protects the app again", async () => {
        await page.goto(`${WEB_URL}/dashboard`);
        await waitForText(name);
        await click("Log out");
        await waitForPath(/^\/login$/);
        assert.equal(await page.evaluate(() => localStorage.getItem("token")), null);

        await page.goto(`${WEB_URL}/dashboard`);
        await waitForPath(/^\/login$/);
    });
});

describe("browser health", () => {
    // Dev-server noise, not app errors: React StrictMode opens and closes the
    // socket twice on mount, and navigating away aborts in-flight sockets and
    // lazy page loads. A production build (vite build) logs none of these.
    const devNoise = [
        /can.t establish a connection to the server at ws:/i,
        /was interrupted while the page was loading/i,
        /error loading dynamically imported module/i,
        /React DevTools/i,
    ];

    it("logged no unexpected console errors", () => {
        const errors = consoleErrors.filter((message) => !devNoise.some((pattern) => pattern.test(message)));
        assert.deepEqual(errors, []);
    });

    it("made no unexpected failing API calls", () => {
        // After deleting, the open video page asking for the video gets a 404.
        const unexpected = failedApiCalls.filter((call) => !/^404 GET .*\/api\/videos\/[\w-]+/.test(call));
        assert.deepEqual(unexpected, []);
    });
});
