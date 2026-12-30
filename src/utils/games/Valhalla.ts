import axios from 'axios';
import type { AutocompleteInteraction } from 'discord.js';
import { z } from 'zod';
import { config, isValhallaEnabled } from '../../config/Config.js';

const difficulty = z.enum(['easy', 'medium', 'hard']);
const theme = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const seed = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
const word = z.string().regex(/^[a-z]{3,10}$/);
const clue = z.string().trim().min(1).max(240);
const position = z.object({ column: z.int().min(1).max(10), row: z.int().min(1).max(10) });
const optionsSchema = z.object({
    count: z.int().min(1).max(5).optional(),
    difficulty: difficulty.optional(),
    seed: seed.optional(),
    theme: theme.optional(),
});
export type GameOptions = z.input<typeof optionsSchema>;
export const wordEntrySchema = z.object({
    definition: z.array(z.string()).min(1),
    partOfSpeech: z.string(),
    pronunciation: z.string(),
    word: z
        .string()
        .regex(/^[a-z]+(?:-[a-z]+)*$/i)
        .max(32),
});
const catalogSchema = z.object({
    difficulties: z.array(difficulty).min(1),
    modes: z.array(z.enum(['scramble', 'quiz', 'mixed'])).min(1),
    themes: z.array(theme).min(1),
});
const packSchema = z.object({
    rounds: z
        .array(
            z.discriminatedUnion('mode', [
                z.object({
                    difficulty,
                    mode: z.literal('quiz'),
                    prompt: z.object({ choices: z.array(word).length(4), clue }),
                    solution: z.object({ choice: z.int().min(1).max(4), word }),
                }),
                z.object({
                    difficulty,
                    mode: z.literal('scramble'),
                    prompt: z.object({ clue, scrambled: word }),
                    solution: z.object({ word }),
                }),
            ])
        )
        .min(1)
        .max(5),
    seed,
    theme,
});
const gridSchema = z.object({
    prompt: z.object({
        clues: z
            .array(z.object({ clue, length: z.int().min(3).max(10) }))
            .min(1)
            .max(5),
        rows: z.array(z.string().regex(/^[A-Z]{10}$/)).length(10),
    }),
    seed,
    solution: z.object({
        placements: z
            .array(z.object({ end: position, start: position, word }))
            .min(1)
            .max(5),
    }),
    theme,
});
export type GamePack = z.infer<typeof packSchema>;
export type GameGrid = z.infer<typeof gridSchema>;

export class ValhallaError extends Error {
    readonly status: number;
    readonly retryAt?: number;
    constructor(status: number, retryAt?: number) {
        super('Word service request failed');
        this.status = status;
        this.retryAt = retryAt;
    }
}

export function gameError(error: unknown): string {
    if (error instanceof ValhallaError) {
        if (error.retryAt && (error.status === 429 || error.status === 503)) {
            return `The word service is busy. Try again <t:${Math.ceil(error.retryAt / 1000)}:R>.`;
        }
        switch (error.status) {
            case 400:
                return 'Check the theme, difficulty and count. A seed takes 1 to 48 letters, numbers, underscores or hyphens.';
            case 401:
            case 403:
                return 'The word service is disabled or needs a new key. Please contact the bot owner.';
            case 404:
            case 405:
                return 'This feature needs Valhalla v1.3.0. Try /hangman or plain /scramble while the service updates.';
            default:
                break;
        }
    }
    return 'The word service is unavailable right now. Please try again later.';
}

export function normalizeOptions(
    selectedTheme?: string | null,
    selectedDifficulty?: string | null,
    count?: number | null,
    code?: string | null
): GameOptions {
    const parsed = optionsSchema.safeParse({
        count: count ?? undefined,
        difficulty: selectedDifficulty?.trim().toLowerCase(),
        seed: code ?? undefined,
        theme: selectedTheme?.trim().toLowerCase(),
    });
    if (!parsed.success) {
        throw new ValhallaError(400);
    }
    return parsed.data;
}

let busy: { base: string; until: number; status: number } | undefined;
let inFlight = 0;
function baseUrl() {
    return config.VALHALLA_API_URI.replace(/\/+$/, '');
}

// Never propagate Axios errors, which can include the bearer header, guesses and solutions.
async function request(
    path: string,
    params: Record<string, string | number | boolean | undefined>,
    image: boolean
) {
    const base = baseUrl();
    const url = URL.parse(base);
    if (
        !url ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (url.protocol !== 'https:' &&
            !(
                url.protocol === 'http:' &&
                ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
            ))
    ) {
        throw new ValhallaError(403);
    }
    const key = config.VALHALLA_API_KEY.trim();
    if (!key || /[\s,]/.test(key) || key.length > 512) {
        throw new ValhallaError(401);
    }
    if (busy?.base === base && Date.now() < busy.until) {
        throw new ValhallaError(busy.status, busy.until);
    }
    if (inFlight >= 6) {
        throw new ValhallaError(503, Date.now() + 1000);
    }
    inFlight++;
    try {
        const response = await axios.get(base + path, {
            headers: { Authorization: `Bearer ${key}` },
            maxContentLength: image ? 8_000_000 : 100_000,
            maxRedirects: 0,
            params,
            responseType: image ? 'arraybuffer' : 'json',
            signal: AbortSignal.timeout(8000),
            timeout: 8000,
        });
        const headers = response.headers;
        if (String(headers?.['x-ratelimit-remaining']) === '0') {
            const until = Number(headers?.['x-ratelimit-reset']) * 1000;
            if (Number.isSafeInteger(until) && until > Date.now()) {
                busy = { base, until, status: 429 };
            }
        }
        return response;
    } catch (error) {
        const response = (
            error as { response?: { status?: number; headers?: Record<string, string> } } | null
        )?.response;
        const status = response?.status ?? 0;
        if (status === 429 || status === 503 || status === 401 || status === 403) {
            const seconds = Number(response?.headers?.['retry-after']);
            const delay =
                Number.isFinite(seconds) && seconds > 0 ? seconds : status === 503 ? 5 : 60;
            const until = Math.max(busy?.base === base ? busy.until : 0, Date.now() + delay * 1000);
            busy = { base, status, until };
            throw new ValhallaError(status, until);
        }
        throw new ValhallaError(status);
    } finally {
        inFlight--;
    }
}

export async function valhallaGet<T>(
    path: string,
    schema: z.ZodType<T>,
    params: Record<string, string | number | undefined> = {}
): Promise<T> {
    const { data } = await request(path, params, false);
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
        throw new ValhallaError(502);
    }
    return parsed.data;
}

export async function hangmanImage(state: {
    word: string;
    guessed: string;
    hangmanState: number;
    showWord: boolean;
}): Promise<Buffer> {
    const { data, headers } = await request('/hangman', state, true);
    if (!data?.byteLength || /text|json/i.test(String(headers?.['content-type'] ?? ''))) {
        throw new ValhallaError(502);
    }
    const bytes = Buffer.from(data);
    // The current renderer returns PNG. Some older hosts still send a JPEG.
    if (bytes.readUInt8(0) === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return bytes;
    }
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
        throw new ValhallaError(502);
    }
    return bytes;
}

const defaultThemes = [
    'arts',
    'craft',
    'nature',
    'science',
    'sports',
    'technology',
    'travel',
    'writing',
];
let catalog: { base: string; themes: string[]; expires: number } | undefined;

// Autocomplete must finish inside Discord's deadline even on a cold or older API.
// The first keystroke starts one background request and uses the released catalog.
export async function themeAutocomplete(interaction: AutocompleteInteraction) {
    if (!isValhallaEnabled()) {
        return await interaction.respond([]);
    }
    const base = baseUrl();
    if (catalog?.base !== base || catalog.expires <= Date.now()) {
        const snapshot = { base, themes: defaultThemes, expires: Date.now() + 60_000 };
        catalog = snapshot;
        valhallaGet('/games', catalogSchema)
            .then((result) => {
                snapshot.themes = result.themes;
                snapshot.expires = Date.now() + 3_600_000;
            })
            .catch(() => undefined);
    }
    const input = interaction.options.getFocused().trim().toLowerCase();
    await interaction.respond(
        catalog.themes
            .filter((t) => t.includes(input))
            .slice(0, 25)
            .map((value) => ({ name: value, value }))
    );
}

function matchesDraw(
    draw: { theme: string; seed: string },
    options: GameOptions,
    words: string[],
    defaultCount: number
) {
    return (
        (!options.theme || draw.theme === options.theme) &&
        (!options.seed || draw.seed === options.seed) &&
        words.length === (options.count ?? defaultCount) &&
        new Set(words).size === words.length
    );
}

export async function getGamePack(
    mode: 'quiz' | 'scramble' | 'mixed',
    options: GameOptions
): Promise<GamePack> {
    const pack = await valhallaGet('/games/rounds', packSchema, { ...options, mode });
    const valid = pack.rounds.every((round, index) => {
        const expected = mode === 'mixed' ? (index % 2 === 0 ? 'scramble' : 'quiz') : mode;
        if (
            round.mode !== expected ||
            (options.difficulty && round.difficulty !== options.difficulty)
        ) {
            return false;
        }
        const answer = round.solution.word;
        if (round.mode === 'quiz') {
            return (
                new Set(round.prompt.choices).size === 4 &&
                round.prompt.choices[round.solution.choice - 1] === answer
            );
        }
        return (
            round.prompt.scrambled !== answer &&
            [...round.prompt.scrambled].sort().join('') === [...answer].sort().join('')
        );
    });
    if (
        !(
            valid &&
            matchesDraw(
                pack,
                options,
                pack.rounds.map((r) => r.solution.word),
                1
            )
        )
    ) {
        throw new ValhallaError(502);
    }
    return pack;
}

export async function getGameGrid(options: GameOptions): Promise<GameGrid> {
    const grid = await valhallaGet('/games/grid', gridSchema, options);
    const { placements } = grid.solution;
    const valid = placements.every(({ word: answer, start, end }, i) => {
        if (answer.length !== grid.prompt.clues[i]?.length) {
            return false;
        }
        const dr = (end.row - start.row) / (answer.length - 1);
        const dc = (end.column - start.column) / (answer.length - 1);
        if (
            !(Number.isInteger(dr) && Number.isInteger(dc)) ||
            Math.max(Math.abs(dr), Math.abs(dc)) !== 1
        ) {
            return false;
        }
        return [...answer].every(
            (letter, j) =>
                grid.prompt.rows[start.row - 1 + j * dr]?.[start.column - 1 + j * dc] ===
                letter.toUpperCase()
        );
    });
    if (
        !valid ||
        grid.prompt.clues.length !== placements.length ||
        !matchesDraw(
            grid,
            options,
            placements.map((p) => p.word),
            5
        )
    ) {
        throw new ValhallaError(502);
    }
    return grid;
}
