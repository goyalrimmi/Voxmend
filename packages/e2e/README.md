# Voxmend end-to-end tests

These tests run against the **running** app, using a real database, storage,
queue, worker, Whisper and browser. Nothing is mocked.

```bash
pnpm test:e2e        # everything (~1 min)
pnpm test:e2e:api    # backend only
pnpm test:e2e:ui     # browser only
```

## Before you run

1. Start the app and its services:
   ```bash
   docker compose -f apps/backend/docker-compose.yml up -d
   pnpm dev                       # API, video worker and web app
   ```
2. Have **ffmpeg** (for `ffprobe`) and **Firefox** installed. The browser
   tests drive your installed Firefox through WebDriver BiDi, so there's no
   browser download. Set `FIREFOX_PATH` if Firefox isn't on your `PATH`.

If the API is down, unhealthy, or has no worker connected, the run stops
straight away and says what to start.

## What's covered

**`tests/api.test.mjs`** covers the backend:
- the health endpoint
- sign-up, login and `/me`, including bad input, wrong passwords, and
  forged, missing or non-Bearer tokens
- presigned uploads, including the bucket CORS preflight the browser needs
- video registration checks: size mismatch, missing object, another user's
  storage key, invalid fields
- Socket.IO login checks
- the full lifecycle:
  - upload, then analysis and transcription, ending in REVIEW
  - progress events arrive in order and never include user IDs
  - render with all cuts: a valid, shorter video, and a second render
    request while one is running is refused (409)
  - re-render with no cuts gives the full length
  - delete removes the database row and both files in storage
- a second user can't see, subscribe to, render or delete someone else's video
- `reviewCuts: false` goes straight to COMPLETED
- a corrupt upload is retried, then marked FAILED, without making the app
  unhealthy

**`tests/ui.test.mjs`** covers the web app in Firefox:
- signed-out redirects, the 404 page, the wrong-password error, the
  password-mismatch check, and no horizontal scroll on a phone-sized screen
- the full user journey: sign up → upload → live progress → cut review →
  render → before/after comparison → reload → dashboard → dark theme →
  delete → sign out
- no unexpected console errors or failing API calls during the run

Steps in a journey depend on each other. When one fails, the rest are
skipped instead of failing one after another. A failed browser step saves a
screenshot to `packages/e2e/artifacts/`.

## Test data

Each run creates accounts named `e2e-<run id>-<name>@example.test`. At the
end it deletes their videos through the API, which also removes the files
from storage, then deletes the accounts from the database. For that last
step it reads `DATABASE_URL` from `apps/backend/.env`. Without it, the
accounts are left behind and the run warns you.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `E2E_API_URL` | `http://localhost:5000` | API base URL |
| `E2E_WEB_URL` | `http://localhost:5173` | Web app URL (also the origin used for the CORS check) |
| `E2E_PROCESSING_TIMEOUT` | `600` | Seconds to wait for analysis or render (the first run may need to download the Whisper model) |
| `E2E_HEADFUL` | unset | Set to `1` to watch the browser |
| `FIREFOX_PATH` | found on `PATH` | Firefox executable |

## The fixture video

`fixtures/stutter.mp4` is 15.8s of synthetic speech with deliberate
disfluencies: "um", "I I I", "uh", "so so", "the the". To regenerate it:

```bash
espeak-ng -s 140 -w speech.wav "Hello everyone. Um, today I I I want to talk about, uh, video editing. So so the the main idea is really simple. You record yourself, and the app removes the mistakes."
ffmpeg -f lavfi -i color=c=navy:s=640x360:r=25 -i speech.wav -shortest \
  -c:v libx264 -pix_fmt yuv420p -c:a aac packages/e2e/fixtures/stutter.mp4
```
