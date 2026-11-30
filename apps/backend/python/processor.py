"""Transcribe a video, find stutters, stretched sounds and filler words, and render a clean copy.

Usage:
    processor.py <input_video> <output_video>
        Analyze and render in one go, applying every detected cut.
    processor.py analyze <input_video> <analysis_json>
        Transcribe and detect cuts only; write words and cuts as JSON so a
        person can review them before rendering.
    processor.py render <input_video> <output_video> <cuts_json>
        Render with the given cuts: a JSON list of {"start", "end"} seconds.

Progress is reported to the worker as one JSON object per line on stdout.

Environment:
    WHISPER_MODEL         faster-whisper model size (default: "small")
    WHISPER_LANGUAGE      force a language code such as "en" (default: auto)
    VOXMEND_REMOVE_FILLERS  "0" to keep filler words like "um" (default: "1")
"""

import json
import os
import re
import subprocess
import sys
import tempfile

import numpy as np
from faster_whisper import WhisperModel

SAMPLE_RATE = 16000

MODEL_SIZE = os.environ.get("WHISPER_MODEL", "small")
LANGUAGE = os.environ.get("WHISPER_LANGUAGE") or None
REMOVE_FILLERS = os.environ.get("VOXMEND_REMOVE_FILLERS", "1") != "0"

# Whisper is trained to write "clean" text and silently drops stutters and
# fillers. A disfluent prompt nudges it to transcribe speech verbatim.
VERBATIM_PROMPT = (
    "Umm, let me think, like, hmm... Okay, so, uh, here's what I- I- I mean. "
    "The the thing is, we we need to, um, you know, b- b- basically finish it."
)

# Longest phrase (in words) that is checked for an immediate repeat.
MAX_PHRASE_WORDS = 4

# Longest pause between a word and its repeat that still counts as a stutter.
MAX_REPEAT_GAP = 1.5

FILLER_WORDS = {
    "um", "umm", "ummm", "uhm", "uh", "uhh", "uhhh", "er", "err", "erm",
    "hmm", "hmmm", "hm", "mm", "mmm", "mhm",
}

# Words that are commonly doubled on purpose ("I had had enough",
# "I said that that was fine"). Only kept when spoken without a pause.
INTENTIONAL_DOUBLES = {"had", "that"}
INTENTIONAL_DOUBLE_MAX_GAP = 0.25

# Real words that often start the next word ("a about", "in inside", "the
# theater"). On their own they are not a cut-off attempt at that word.
COMMON_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "do", "for",
    "from", "go", "he", "her", "here", "him", "his", "i", "if", "in", "is",
    "it", "its", "me", "my", "no", "not", "of", "on", "one", "or", "our",
    "out", "over", "see", "she", "so", "some", "than", "the", "them", "then",
    "there", "they", "this", "to", "up", "us", "was", "we", "what", "when",
    "with", "you", "your",
}

# Different spellings Whisper picks for the same sound.
HOMOPHONES = {
    "two": "to", "too": "to",
    "four": "for", "fore": "for",
    "their": "there", "they're": "there",
    "you're": "your",
    "it's": "its",
    "won": "one",
    "right": "write",
}

# Whisper sometimes writes small numbers as digits ("2. 2. To be honest").
DIGITS = {
    "0": "zero", "1": "one", "2": "to", "3": "three", "4": "for",
    "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine",
}

# Boundary refinement. Whisper's word timestamps can be ~0.3s off, so each
# cut edge is moved to where speech actually starts again after a pause.
FRAME = 0.01
ONSET_SEARCH_BEFORE = 0.25
ONSET_SEARCH_AFTER = 0.4
MIN_PAUSE = 0.04
# Keep this much of the pause in front of each word so joins sound natural.
ONSET_MARGIN = 0.03
# A frame is silent below this fraction of the loud speech level (~ -24 dB).
SILENCE_RATIO = 0.06

# Each kept segment is faded in/out this long to avoid clicks at the joins.
AUDIO_FADE = 0.012

# Prolongations ("sssaw", "reeeally"): a sound held so long that the
# spectrum barely changes. Spectral shape is compared between frames
# PROLONG_LAG apart; a stretch that stays below PROLONG_MAX_CHANGE for
# PROLONG_MIN_LENGTH is held too long. Silence is just as steady, so frames
# must be PROLONG_MIN_LOUDNESS dB above the recording's noise floor.
PROLONG_HOP = 160  # 10 ms at 16 kHz
PROLONG_WINDOW = 400  # 25 ms
PROLONG_BANDS = np.geomspace(100, 7600, 25)
PROLONG_SMOOTH = 5  # frames
PROLONG_LAG = 10  # frames (100 ms)
PROLONG_MAX_CHANGE = 0.40
PROLONG_MIN_LOUDNESS = 10.0
PROLONG_MIN_LENGTH = 0.45
PROLONG_MAX_GAP = 3  # frames of change tolerated inside a held sound
# How much of the held sound to keep at each end so the word still sounds
# natural, just not stretched.
PROLONG_KEEP = 0.15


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


# --------------------------------------------------------------------------
# Transcription
# --------------------------------------------------------------------------


def transcribe(audio, duration):
    report("loading_model", model=MODEL_SIZE)

    model = WhisperModel(MODEL_SIZE, device="cpu", compute_type="int8")

    report("transcribing")

    segments, info = model.transcribe(
        audio,
        language=LANGUAGE,
        word_timestamps=True,
        initial_prompt=VERBATIM_PROMPT,
        # Conditioning on earlier (clean) text makes Whisper drift back to
        # tidy transcripts, which hides stutters later in the video.
        condition_on_previous_text=False,
        vad_filter=True,
        # Keep short stutter fragments that the default VAD would drop.
        vad_parameters={"min_silence_duration_ms": 500, "speech_pad_ms": 200},
    )

    words = []
    progress = PercentReporter("transcribing_progress")

    # `segments` is a lazy generator: transcription happens as we iterate.
    for segment in segments:
        if duration > 0:
            progress.update(segment.end / duration)

        for word in segment.words or []:
            text = word.word.strip()

            # Skip punctuation-only "words" (Whisper sometimes emits a lone "-").
            if not normalize_word(text):
                continue

            words.append({
                "text": text,
                "start": round(word.start, 3),
                "end": round(word.end, 3),
                "probability": round(word.probability, 3),
            })

    progress.update(1.0)

    report(
        "transcription_complete",
        language=info.language,
        word_count=len(words),
        words=words,
    )

    return words


# --------------------------------------------------------------------------
# Detection
# --------------------------------------------------------------------------


def normalize_word(text):
    word = text.lower().replace("’", "'")
    word = re.sub(r"[^\w'-]", "", word).strip("-'")
    word = word.replace("-", "")
    word = DIGITS.get(word, word)
    return HOMOPHONES.get(word, word)


def is_fragment_of(raw, fragment, following, repeated=False):
    """True for a cut-off start of the next word: "b-" / "buh" / "wa" before
    "but" / "wanna". `repeated` is set when the fragment was said more than
    once ("wa wa wanna"), which is a stutter even if it is a real word."""
    if not fragment or not following or fragment == following:
        return False

    # Whisper writes an explicit cut-off as "b-" or "wh-".
    if raw.rstrip(",.").endswith("-"):
        return following.startswith(fragment[:2]) or following[0] == fragment[0]

    if len(following) <= 2:
        return False

    # Spoken fragments: consonants, optionally followed by "uh"/"h" ("buh", "th").
    match = re.fullmatch(r"([bcdfgjklmnpqrstvwxyz]{1,3})(uh|h)?", fragment)
    if match and following.startswith(match.group(1)):
        return True

    # A short start of the next word ("wa wanna", "ca can"). Common words are
    # skipped unless repeated: "a about" or "in inside" are normal speech.
    if len(fragment) > 4 or len(fragment) >= len(following):
        return False

    if fragment in COMMON_WORDS and not repeated:
        return False

    return following.startswith(fragment)


def detect_disfluencies(words):
    """Return what to remove, as word ranges with the reason for each.

    Every candidate removes words[first:last + 1]; the cut runs from the
    start of `first` to the start of the word that follows `last`.
    """
    # Drop punctuation-only "words" (Whisper sometimes emits a lone "-"),
    # otherwise "The - the" would not be seen as a repeat.
    words = [w for w in words if normalize_word(w["text"])]
    tokens = [normalize_word(w["text"]) for w in words]
    candidates = []
    i = 0

    def add(first, last, kind):
        following = words[last + 1] if last + 1 < len(words) else None
        candidates.append({
            "kind": kind,
            "first_word": first,
            "last_word": last,
            "text": " ".join(w["text"] for w in words[first:last + 1]),
            "remove_start": words[first]["start"],
            "remove_end": words[last]["end"],
            "keep_start": following["start"] if following else words[last]["end"],
        })

    while i < len(words):
        token = tokens[i]

        if REMOVE_FILLERS and token in FILLER_WORDS:
            add(i, i, "filler")
            i += 1
            continue

        # Part-word repetition: "wa wa wanna", "ca ca can". Every copy of
        # the fragment is a stutter, so the whole run is one cut.
        last = i
        while (
            last + 1 < len(words)
            and tokens[last + 1] == token
            and words[last + 1]["start"] - words[last]["end"] <= MAX_REPEAT_GAP
        ):
            last += 1

        if (
            last > i
            and last + 1 < len(words)
            and words[last + 1]["start"] - words[last]["end"] <= MAX_REPEAT_GAP
            and is_fragment_of(words[last]["text"], token, tokens[last + 1], repeated=True)
        ):
            add(i, last, "fragment")
            i = last + 1
            continue

        # Repeated word or phrase: the first copy is the stutter. Check the
        # longest phrase first so "we need to, we need to" is one cut.
        repeat = 0
        for n in range(min(MAX_PHRASE_WORDS, (len(words) - i) // 2), 0, -1):
            if tokens[i:i + n] != tokens[i + n:i + 2 * n]:
                continue

            gap = words[i + n]["start"] - words[i + n - 1]["end"]

            if gap > MAX_REPEAT_GAP:
                continue

            if n == 1 and token in INTENTIONAL_DOUBLES and gap < INTENTIONAL_DOUBLE_MAX_GAP:
                continue

            repeat = n
            break

        if repeat:
            add(i, i + repeat - 1, "repetition")
            i += repeat
            continue

        if i + 1 < len(words) and is_fragment_of(words[i]["text"], token, tokens[i + 1]):
            add(i, i, "fragment")
            i += 1
            continue

        i += 1

    return candidates


def spectral_features(audio):
    """Per 10 ms frame: spectral change over PROLONG_LAG and loudness (dB)."""
    count = (len(audio) - PROLONG_WINDOW) // PROLONG_HOP
    if count <= PROLONG_LAG:
        return np.array([]), np.array([])

    window = np.hanning(PROLONG_WINDOW).astype(np.float32)
    freqs = np.fft.rfftfreq(512, 1 / SAMPLE_RATE)
    masks = [
        (freqs >= lo) & (freqs < hi)
        for lo, hi in zip(PROLONG_BANDS[:-1], PROLONG_BANDS[1:])
    ]
    offsets = np.arange(PROLONG_WINDOW)[None, :]
    bands = np.empty((count, len(masks)), dtype=np.float32)

    # In chunks, so long recordings don't need one huge FFT matrix.
    for lo in range(0, count, 4096):
        hi = min(count, lo + 4096)
        index = offsets + PROLONG_HOP * np.arange(lo, hi)[:, None]
        power = np.abs(np.fft.rfft(audio[index] * window, n=512)) ** 2
        bands[lo:hi] = np.stack([power[:, m].sum(axis=1) for m in masks], axis=1)

    loudness = 10 * np.log10(bands.sum(axis=1) + 1e-10)

    kernel = np.ones(PROLONG_SMOOTH) / PROLONG_SMOOTH
    smooth = np.stack(
        [np.convolve(bands[:, b], kernel, "same") for b in range(bands.shape[1])],
        axis=1,
    )
    shape = np.log10(smooth + 1e-10)
    shape -= shape.mean(axis=1, keepdims=True)

    change = np.full(count, np.inf)
    change[PROLONG_LAG:] = np.sqrt(
        ((shape[PROLONG_LAG:] - shape[:-PROLONG_LAG]) ** 2).mean(axis=1)
    )

    return change, loudness


def held_sounds(audio):
    """(start, end) seconds of every sound held for PROLONG_MIN_LENGTH+."""
    change, loudness = spectral_features(audio)
    if len(change) == 0:
        return []

    floor = np.percentile(loudness, 5)
    steady = (change < PROLONG_MAX_CHANGE) & (loudness > floor + PROLONG_MIN_LOUDNESS)
    frame = PROLONG_HOP / SAMPLE_RATE
    spans = []
    first = last = None

    for index in np.flatnonzero(steady):
        if last is not None and index - last > PROLONG_MAX_GAP + 1:
            spans.append((first, last))
            first = None
        if first is None:
            first = index
        last = index

    if first is not None:
        spans.append((first, last))

    held = []
    for first, last in spans:
        # A frame compares itself with the one PROLONG_LAG earlier, so the
        # steady sound began PROLONG_LAG frames before the first match.
        start = (first - PROLONG_LAG) * frame
        end = (last + 1) * frame
        if end - start >= PROLONG_MIN_LENGTH:
            held.append((max(0.0, start), end))

    return held


def detect_prolongations(audio, words, cuts):
    """Candidates that shorten held sounds inside words.

    The middle of the held sound is removed; PROLONG_KEEP is kept at each
    end. Sounds inside words that are already being cut are skipped.
    """
    candidates = []

    for start, end in held_sounds(audio):
        # The word the held sound belongs to: the one it overlaps the most.
        best, overlap = None, 0.0
        for index, word in enumerate(words):
            shared = min(end, word["end"]) - max(start, word["start"])
            if shared > overlap:
                best, overlap = index, shared

        if best is None or overlap < 0.2:
            continue

        remove_start = start + PROLONG_KEEP
        remove_end = end - PROLONG_KEEP

        if any(c["start"] < remove_end and remove_start < c["end"] for c in cuts):
            continue

        candidates.append({
            "kind": "prolongation",
            "first_word": best,
            "last_word": best,
            "text": words[best]["text"],
            "remove_start": round(remove_start, 3),
            "remove_end": round(remove_end, 3),
            "keep_start": round(remove_end, 3),
            "exact": True,
        })

    return candidates


# --------------------------------------------------------------------------
# Cutting
# --------------------------------------------------------------------------


def frame_energy(audio):
    size = int(FRAME * SAMPLE_RATE)
    usable = len(audio) // size * size
    frames = audio[:usable].reshape(-1, size)
    return np.sqrt((frames ** 2).mean(axis=1))


def speech_onsets(energy):
    """Times (seconds) where speech resumes after a pause of MIN_PAUSE+."""
    if len(energy) == 0:
        return np.array([])

    threshold = max(np.percentile(energy, 95) * SILENCE_RATIO, 1e-4)
    onsets = []
    silent_run = 0

    for index, value in enumerate(energy):
        if value < threshold:
            silent_run += 1
            continue

        if silent_run * FRAME >= MIN_PAUSE:
            onsets.append(index * FRAME)

        silent_run = 0

    return np.array(onsets)


def quietest_point(energy, start, end, fallback):
    """Time of the lowest-energy frame between `start` and `end` seconds."""
    lo = max(0, int(start / FRAME))
    hi = min(len(energy), int(end / FRAME) + 1)

    if hi - lo < 2:
        return fallback

    return (lo + int(np.argmin(energy[lo:hi]))) * FRAME + FRAME / 2


def snap_to_onset(onsets, energy, target, earliest, latest):
    """Move `target` to just before the closest real speech onset.

    Only onsets within [earliest, latest] are considered. Without a pause
    nearby (connected speech) fall back to the quietest point near `target`.
    """
    lo = max(earliest, target - ONSET_SEARCH_BEFORE)
    hi = min(latest, target + ONSET_SEARCH_AFTER)
    nearby = onsets[(onsets >= lo) & (onsets <= hi)]

    if len(nearby):
        onset = nearby[np.argmin(np.abs(nearby - target))]
        return max(earliest, onset - ONSET_MARGIN)

    return quietest_point(energy, target - 0.08, target + 0.01, target)


def align_cuts(candidates, audio):
    """Align each candidate to the audio; returns one cut dict per candidate.

    Each cut runs from the onset of the removed word(s) to the onset of the
    word that is kept, so the natural pause before the stutter survives and
    nothing of the kept word is clipped. Candidates that can't be placed
    safely are dropped.
    """
    duration = len(audio) / SAMPLE_RATE
    energy = frame_energy(audio)
    onsets = speech_onsets(energy)
    cuts = []

    for candidate in candidates:
        remove_start = candidate["remove_start"]
        keep_start = candidate["keep_start"]

        if not (0 <= remove_start < keep_start <= duration):
            continue

        if candidate.get("exact"):
            # Cut inside a held sound: there is no onset to snap to.
            start, end = remove_start, keep_start
        else:
            start = snap_to_onset(onsets, energy, remove_start, 0.0, keep_start)
            end = snap_to_onset(onsets, energy, keep_start, start + 0.08, duration)

        if end - start < 0.05:
            continue

        cuts.append({
            "kind": candidate["kind"],
            "text": candidate["text"],
            "start": round(float(start), 3),
            "end": round(float(end), 3),
            "first_word": candidate.get("first_word"),
            "last_word": candidate.get("last_word"),
        })

    return cuts


def merge_cuts(cuts):
    """Merge overlapping or touching cuts into (start, end, count) tuples.

    Adjacent cuts ("I I I") become one; `count` is how many stutters a
    merged cut removes.
    """
    ordered = sorted([float(c["start"]), float(c["end"]), 1] for c in cuts)
    merged = []

    for cut in ordered:
        if merged and cut[0] <= merged[-1][1] + 0.05:
            merged[-1][1] = max(merged[-1][1], cut[1])
            merged[-1][2] += cut[2]
        else:
            merged.append(cut)

    return [(round(s, 3), round(e, 3), n) for s, e, n in merged]


def plan_cuts(candidates, audio):
    """Aligned and merged cuts, as (start, end, count) tuples."""
    return merge_cuts(align_cuts(candidates, audio))


def has_video_stream(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=codec_type", "-of", "csv=p=0", path],
        capture_output=True, text=True,
    )
    return "video" in result.stdout


def create_processed_video(input_path, output_path, cuts, duration):
    retained = []
    cursor = 0.0

    for start, end, _ in cuts:
        if start > cursor:
            retained.append((cursor, start))

        cursor = max(cursor, end)

    if cursor < duration:
        retained.append((cursor, duration))

    retained = [(s, e) for s, e in retained if e - s > 0.02]

    if not retained:
        raise ValueError("No valid video segments remain")

    report(
        "editing_video",
        cuts=len(cuts),
        retained_segments=len(retained),
    )

    with_video = has_video_stream(input_path)
    filters = []

    for i, (start, end) in enumerate(retained):
        length = end - start
        fade = min(AUDIO_FADE, length / 4)

        if with_video:
            filters.append(
                f"[0:v:0]trim=start={start}:end={end},"
                f"setpts=PTS-STARTPTS[v{i}]"
            )

        filters.append(
            f"[0:a:0]atrim=start={start}:end={end},"
            f"asetpts=PTS-STARTPTS,"
            f"afade=t=in:st=0:d={fade},"
            f"afade=t=out:st={length - fade}:d={fade}[a{i}]"
        )

    if with_video:
        inputs = "".join(f"[v{i}][a{i}]" for i in range(len(retained)))
        filters.append(f"{inputs}concat=n={len(retained)}:v=1:a=1[outv][outa]")
        maps = ["-map", "[outv]", "-map", "[outa]"]
        codecs = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"]
    else:
        inputs = "".join(f"[a{i}]" for i in range(len(retained)))
        filters.append(f"{inputs}concat=n={len(retained)}:v=0:a=1[outa]")
        maps = ["-map", "[outa]"]
        codecs = []

    command = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-nostats",
        "-progress", "pipe:1",
        "-i", input_path,
        "-filter_complex", ";".join(filters),
        *maps,
        *codecs,
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
        output_path,
    ]

    output_duration = sum(end - start for start, end in retained)
    run_ffmpeg_with_progress(command, output_duration)

    removed = sum(n for _, _, n in cuts)

    report(
        "video_rendered",
        output=output_path,
        cuts=removed,
        seconds_removed=round(duration - output_duration, 2),
        input_duration=round(duration, 3),
        output_duration=round(output_duration, 3),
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


def load_audio(video_path):
    report("extracting_audio")
    audio = extract_audio(video_path)
    duration = len(audio) / SAMPLE_RATE

    report(
        "audio_extracted",
        duration_seconds=round(duration, 2),
    )

    return audio, duration


def analyze(video_path, audio, duration):
    """Transcribe and detect; returns (words, aligned cuts)."""
    words = transcribe(audio, duration)
    candidates = detect_disfluencies(words)
    cuts = align_cuts(candidates, audio)

    prolongations = detect_prolongations(audio, words, cuts)
    candidates += prolongations
    cuts = sorted(cuts + align_cuts(prolongations, audio), key=lambda c: c["start"])

    report(
        "repetition_detection_complete",
        candidate_count=len(cuts),
        candidates=candidates,
    )

    return words, cuts


def run_analyze(video_path, analysis_path):
    audio, duration = load_audio(video_path)
    words, cuts = analyze(video_path, audio, duration)

    analysis = {
        "duration": round(duration, 3),
        "words": [
            {"text": w["text"], "start": float(w["start"]), "end": float(w["end"])}
            for w in words
        ],
        "cuts": [
            {"id": f"c{index}", **cut}
            for index, cut in enumerate(cuts)
        ],
    }

    with open(analysis_path, "w", encoding="utf-8") as file:
        json.dump(analysis, file)

    report("analysis_complete", output=analysis_path, cuts=len(cuts))


def run_render(video_path, output_path, cuts_path):
    with open(cuts_path, encoding="utf-8") as file:
        requested = json.load(file)

    if not isinstance(requested, list):
        raise ValueError("Cuts file must contain a JSON list")

    duration = probe_duration(video_path)
    cuts = []

    for cut in requested:
        start = float(cut["start"])
        end = float(cut["end"])

        if 0 <= start < end <= duration + 0.05:
            cuts.append({"start": start, "end": min(end, duration)})

    create_processed_video(video_path, output_path, merge_cuts(cuts), duration)

    report("processing_complete", output=output_path, repetitions_detected=len(cuts))


def run_full(video_path, output_path):
    audio, duration = load_audio(video_path)
    _, cuts = analyze(video_path, audio, duration)
    merged = merge_cuts(cuts)

    create_processed_video(video_path, output_path, merged, duration)

    report("processing_complete", output=output_path, repetitions_detected=len(cuts))


def probe_duration(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", path],
        capture_output=True, text=True,
    )

    try:
        return float(result.stdout.strip())
    except ValueError as error:
        raise RuntimeError(f"Could not read duration of {path}") from error


def main():
    args = sys.argv[1:]

    if len(args) == 3 and args[0] == "analyze":
        run_analyze(args[1], args[2])
    elif len(args) == 4 and args[0] == "render":
        run_render(args[1], args[2], args[3])
    elif len(args) == 2:
        run_full(args[0], args[1])
    else:
        raise ValueError(
            "Usage: processor.py <input> <output> | "
            "analyze <input> <analysis.json> | "
            "render <input> <output> <cuts.json>"
        )


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report("error", message=str(error))
        sys.exit(1)
