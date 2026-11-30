
import re
import json
import subprocess
import sys
import tempfile
import numpy as np
from faster_whisper import WhisperModel


SAMPLE_RATE = 16000


def report(event, **data):
    print(json.dumps({"event": event, **data}), flush=True)


class PercentReporter:
    """Emit `<event>` with a 0-100 percent, only when the whole number grows."""

    def __init__(self, event):
        self.event = event
        self.last = -1

    def update(self, fraction):
        percent = int(max(0.0, min(1.0, fraction)) * 100)

        if percent > self.last:
            self.last = percent
            report(self.event, percent=percent)


def extract_audio(video_path):
    command = [
        "ffmpeg",
        "-v", "error",
        "-i", str(video_path),
        "-vn",
        "-ac", "1",
        "-ar", str(SAMPLE_RATE),
        "-f", "s16le",
        "-acodec", "pcm_s16le",
        "pipe:1",
    ]

    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    if result.returncode != 0:
        raise RuntimeError(
            "ffmpeg audio extraction failed: "
            + result.stderr.decode(errors="replace").strip()[-2000:]
        )

    if not result.stdout:
        raise ValueError("FFmpeg extracted empty audio")

    return (
        np.frombuffer(result.stdout, dtype=np.int16)
        .astype(np.float32) / 32768.0
    )


def normalize_word(text):
    return re.sub(r"[^\w']", "", text.lower())


def detect_repeated_words(words):
    candidates = []

    for i in range(len(words) - 1):
        first = words[i]
        second = words[i + 1]

        first_text = normalize_word(first["text"])
        second_text = normalize_word(second["text"])

        # Ignore incomplete speech fragments.
        if len(first_text) < 4 or len(second_text) < 4:
            continue

        if first_text != second_text:
            continue

        first_duration = first["end"] - first["start"]
        second_duration = second["end"] - second["start"]
        gap = second["start"] - first["end"]

        # Reject unreliable word boundaries.
        if not (0.08 <= first_duration <= 1.0):
            continue

        if not (0.08 <= second_duration <= 1.0):
            continue

        if not (0 <= gap <= 0.8):
            continue

        candidates.append({
            "word": first_text,
            "remove_start": first["start"],
            "remove_end": first["end"],
            "keep_start": second["start"],
            "keep_end": second["end"],
            "gap": round(gap, 3),
        })

    return candidates


def create_processed_video(input_path, output_path, candidates, duration):
    cuts = []

    for candidate in candidates:
        start = candidate["remove_start"]
        end = candidate["keep_start"]

        word_duration = candidate["remove_end"] - start
        gap = candidate["gap"]

        if not (0 <= start < end <= duration):
            continue

        if not (0.08 <= word_duration <= 1.0):
            continue

        if not (0 <= gap <= 0.8):
            continue

        cuts.append((start, end))

    # Sort and reject overlapping cuts.
    cuts.sort()
    valid_cuts = []

    for start, end in cuts:
        if valid_cuts and start < valid_cuts[-1][1]:
            continue

        valid_cuts.append((start, end))

    # Build retained portions of the original video.
    retained = []
    cursor = 0.0

    for start, end in valid_cuts:
        if start > cursor:
            retained.append((cursor, start))

        cursor = end

    if cursor < duration:
        retained.append((cursor, duration))

    if not retained:
        raise ValueError("No valid video segments remain")

    report(
        "editing_video",
        cuts=len(valid_cuts),
        retained_segments=len(retained),
    )

    filters = []

    for i, (start, end) in enumerate(retained):
        filters.append(
            f"[0:v:0]trim=start={start}:end={end},"
            f"setpts=PTS-STARTPTS[v{i}]"
        )

        filters.append(
            f"[0:a:0]atrim=start={start}:end={end},"
            f"asetpts=PTS-STARTPTS[a{i}]"
        )

    inputs = "".join(
        f"[v{i}][a{i}]" for i in range(len(retained))
    )

    filters.append(
        f"{inputs}concat=n={len(retained)}:v=1:a=1[outv][outa]"
    )

    command = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-nostats",
        "-progress", "pipe:1",
        "-i", input_path,
        "-filter_complex", ";".join(filters),
        "-map", "[outv]",
        "-map", "[outa]",
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
        output_path,
    ]

    output_duration = sum(end - start for start, end in retained)
    run_ffmpeg_with_progress(command, output_duration)

    report(
        "video_rendered",
        output=output_path,
        cuts=len(valid_cuts),
        progress=100,
    )


def run_ffmpeg_with_progress(command, output_duration):
    """Run ffmpeg with `-progress pipe:1` and report render progress."""
    progress = PercentReporter("rendering_progress")

    # stderr goes to a temp file so a chatty ffmpeg can never block on a full pipe.
    with tempfile.TemporaryFile(mode="w+") as stderr_file:
        process = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=stderr_file,
            text=True,
        )

        for line in process.stdout:
            key, _, value = line.strip().partition("=")

            # Despite the name, out_time_ms is in microseconds, like out_time_us.
            if key in ("out_time_us", "out_time_ms") and output_duration > 0:
                try:
                    seconds = int(value) / 1_000_000
                except ValueError:
                    continue

                progress.update(seconds / output_duration)

        return_code = process.wait()

        if return_code != 0:
            stderr_file.seek(0)
            raise RuntimeError(
                f"ffmpeg exited with code {return_code}: "
                f"{stderr_file.read().strip()[-2000:]}"
            )

    progress.update(1.0)


def main():
    if len(sys.argv) != 3:
        raise ValueError(
            "Usage: processor.py <input_video> <output_video>"
        )

    video_path = sys.argv[1]
    output_path = sys.argv[2]

    report("extracting_audio")
    audio = extract_audio(video_path)

    duration = len(audio) / SAMPLE_RATE

    report(
        "audio_extracted",
        duration_seconds=round(duration, 2),
    )

    report("loading_model", model="base")

    model = WhisperModel(
        "base",
        device="cpu",
        compute_type="int8",
    )

    report("transcribing")

    segments, info = model.transcribe(
        audio,
        word_timestamps=True,
        vad_filter=True,
    )

    words = []
    transcription_progress = PercentReporter("transcribing_progress")

    # `segments` is a lazy generator: transcription happens as we iterate.
    for segment in segments:
        if duration > 0:
            transcription_progress.update(segment.end / duration)

        for word in segment.words or []:
            words.append({
                "text": word.word.strip(),
                "start": round(word.start, 3),
                "end": round(word.end, 3),
            })

    report(
        "transcription_complete",
        language=info.language,
        word_count=len(words),
        words=words,
    )

    candidates = detect_repeated_words(words)

    report(
        "repetition_detection_complete",
        candidate_count=len(candidates),
        candidates=candidates,
    )

    create_processed_video(
        video_path,
        output_path,
        candidates,
        duration,
    )

    report(
        "processing_complete",
        output=output_path,
        repetitions_detected=len(candidates),
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report("error", message=str(error))
        sys.exit(1)
