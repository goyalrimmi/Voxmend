import { fileURLToPath } from "node:url";

/** Where the app runs. Override with environment variables. */
export const API_URL = (process.env.E2E_API_URL ?? "http://localhost:5000").replace(/\/$/, "");
export const WEB_URL = (process.env.E2E_WEB_URL ?? "http://localhost:5173").replace(/\/$/, "");

/** How long to wait for a video to be analysed or rendered. */
export const PROCESSING_TIMEOUT_MS = Number(process.env.E2E_PROCESSING_TIMEOUT ?? 600) * 1000;

/** Set E2E_HEADFUL=1 to watch the browser test run. */
export const HEADLESS = !process.env.E2E_HEADFUL;

/** 15.8 s of speech with deliberate stutters and fillers ("um", "I I I", "uh", "so so"). */
export const FIXTURE_VIDEO = fileURLToPath(new URL("../fixtures/stutter.mp4", import.meta.url));

/** Screenshots of failed browser steps go here (git-ignored). */
export const ARTIFACTS_DIR = fileURLToPath(new URL("../artifacts/", import.meta.url));

/** Every account a run creates is e2e-<RUN_ID>-<tag>@example.test, so cleanup can find them. */
export const RUN_ID = Date.now().toString(36);
