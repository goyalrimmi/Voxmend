/** A word from the transcript, times in seconds. */
// `type` rather than `interface` so these can be stored in Prisma Json columns.
export type TranscriptWord = {
    text: string;
    start: number;
    end: number;
};

export const CUT_KINDS = ["repetition", "filler", "fragment", "prolongation"] as const;

export type CutKind = (typeof CUT_KINDS)[number];

/** A detected disfluency the user can switch on or off before rendering. */
export type VideoCut = {
    id: string;
    kind: CutKind;
    /** The words being removed, as transcribed. */
    text: string;
    /** Seconds, aligned to the audio. */
    start: number;
    end: number;
    /** Index range into the transcript, for highlighting. */
    firstWord: number | null;
    lastWord: number | null;
    enabled: boolean;
};

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);

const optionalIndex = (value: unknown): number | null =>
    Number.isInteger(value) && (value as number) >= 0 ? (value as number) : null;

/** Read cuts from a JSON column, dropping anything malformed. */
export function parseCuts(value: unknown): VideoCut[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item): VideoCut[] => {
        if (!item || typeof item !== "object") return [];

        const cut = item as Record<string, unknown>;

        if (
            typeof cut.id !== "string" ||
            !CUT_KINDS.includes(cut.kind as CutKind) ||
            !isFiniteNumber(cut.start) ||
            !isFiniteNumber(cut.end) ||
            cut.end <= cut.start
        ) {
            return [];
        }

        return [
            {
                id: cut.id,
                kind: cut.kind as CutKind,
                text: typeof cut.text === "string" ? cut.text : "",
                start: cut.start,
                end: cut.end,
                firstWord: optionalIndex(cut.firstWord ?? cut.first_word),
                lastWord: optionalIndex(cut.lastWord ?? cut.last_word),
                enabled: cut.enabled !== false,
            },
        ];
    });
}

/** Read a transcript from a JSON column, dropping anything malformed. */
export function parseTranscript(value: unknown): TranscriptWord[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item): TranscriptWord[] => {
        if (!item || typeof item !== "object") return [];

        const word = item as Record<string, unknown>;

        if (
            typeof word.text !== "string" ||
            !isFiniteNumber(word.start) ||
            !isFiniteNumber(word.end)
        ) {
            return [];
        }

        return [{ text: word.text, start: word.start, end: word.end }];
    });
}
