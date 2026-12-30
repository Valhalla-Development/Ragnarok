import './Environment.js';
import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { config } from '../src/config/Config.js';
import {
    gameError,
    getGameGrid,
    getGamePack,
    hangmanImage,
    normalizeOptions,
    themeAutocomplete,
} from '../src/utils/games/Valhalla.js';
import { fetchAndScrambleWord, getRandomWord } from '../src/utils/Util.js';

const original = {
    VALHALLA_API_KEY: config.VALHALLA_API_KEY,
    VALHALLA_API_URI: config.VALHALLA_API_URI,
};
let index = 0;
beforeEach(() => {
    config.VALHALLA_API_URI = `https://fixture${++index}.invalid/v1/`;
    config.VALHALLA_API_KEY = 'test';
});
afterEach(() => {
    Object.assign(config, original);
    mock.restore();
});

test('legacy word endpoints support optional length and keep credentials out of URLs', async () => {
    const get = spyOn(axios, 'get').mockResolvedValue({
        data: { word: 'fjord', definition: ['A narrow inlet.'] },
    });
    expect(await getRandomWord()).toBe('fjord');
    expect(await getRandomWord(5)).toBe('fjord');
    expect(await getRandomWord(7)).toBeNull();
    expect((await fetchAndScrambleWord()).originalWord).toBe('fjord');
    expect(get.mock.calls[1][1].params).toEqual({ length: 5 });
    for (const [url, options] of get.mock.calls) {
        expect(url).not.toContain('test');
        expect(options).toMatchObject({
            headers: { Authorization: 'Bearer test' },
            timeout: 8000,
            maxRedirects: 0,
        });
    }
    config.VALHALLA_API_URI = 'http://untrusted.invalid/v1';
    await expect(getRandomWord()).rejects.toMatchObject({ status: 403 });
    config.VALHALLA_API_URI = 'https://fixture.invalid/v1';
    config.VALHALLA_API_KEY = '';
    await expect(getRandomWord()).rejects.toMatchObject({ status: 401 });
    expect(get).toHaveBeenCalledTimes(4);
});

test('retry windows apply to every route and failures do not include provider details', async () => {
    let now = Date.now();
    spyOn(Date, 'now').mockImplementation(() => now);
    const get = spyOn(axios, 'get')
        .mockRejectedValueOnce({
            response: { status: 429, headers: { 'retry-after': '12' } },
            message: 'sensitive input',
        })
        .mockResolvedValue({
            data: { word: 'wolf' },
            headers: {
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': String(Math.ceil(now / 1000) + 60),
            },
        });
    const error = await getRandomWord().catch((e) => e);
    expect(gameError(error)).toContain(`<t:${Math.ceil((now + 12_000) / 1000)}:R>`);
    expect(JSON.stringify(error)).not.toContain('sensitive');
    await expect(getGamePack('mixed', {})).rejects.toMatchObject({ status: 429 });
    expect(get).toHaveBeenCalledTimes(1);
    now += 12_000;
    expect(await getRandomWord()).toBe('wolf');
    await expect(getRandomWord()).rejects.toMatchObject({ status: 429 });
    expect(get).toHaveBeenCalledTimes(2);
});

test('theme completion shares one catalog request and accepts the server list', async () => {
    const get = spyOn(axios, 'get').mockResolvedValue({
        data: { themes: ['nature', 'navigation'], modes: ['quiz'], difficulties: ['hard'] },
    });
    const interaction = {
        options: { getFocused: () => 'na' },
        respond: mock(() => Promise.resolve()),
    };
    await Promise.all([themeAutocomplete(interaction), themeAutocomplete(interaction)]);
    await themeAutocomplete(interaction);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toEndWith('/v1/games');
    expect(interaction.respond.mock.calls.at(-1)[0].map((c) => c.value)).toEqual([
        'nature',
        'navigation',
    ]);
});

test('invalid options or inconsistent answer keys cannot start a game', async () => {
    const get = spyOn(axios, 'get');
    expect(() => normalizeOptions('nature', 'easy', 6)).toThrow();
    expect(() => normalizeOptions(null, null, 1, 'invalid seed')).toThrow();
    expect(get).not.toHaveBeenCalled();
    const base = { theme: 'nature', seed: 'winter' };
    get.mockResolvedValueOnce({
        data: {
            ...base,
            rounds: [
                {
                    mode: 'quiz',
                    difficulty: 'easy',
                    prompt: { clue: 'A tree', choices: ['pine', 'wolf', 'moon', 'wind'] },
                    solution: { choice: 2, word: 'pine' },
                },
            ],
        },
    }).mockResolvedValueOnce({
        data: {
            ...base,
            prompt: {
                rows: new Array(10).fill('AAAAAAAAAA'),
                clues: [{ length: 4, clue: 'A tree' }],
            },
            solution: {
                placements: [
                    { word: 'pine', start: { row: 1, column: 1 }, end: { row: 1, column: 4 } },
                ],
            },
        },
    });
    await expect(getGamePack('quiz', {})).rejects.toMatchObject({ status: 502 });
    await expect(getGameGrid({ count: 1 })).rejects.toMatchObject({ status: 502 });
});

test('Hangman accepts PNG frames, rejects error bodies and respects a busy encoder', async () => {
    const state = { word: 'wolf', guessed: '', hangmanState: 0, showWord: false };
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce({ data: png, headers: { 'content-type': 'image/png' } })
        .mockResolvedValueOnce({
            data: Buffer.from('error'),
            headers: { 'content-type': 'application/json' },
        })
        .mockRejectedValueOnce({ response: { status: 503, headers: { 'retry-after': '3' } } });
    expect(await hangmanImage(state)).toEqual(png);
    await expect(hangmanImage(state)).rejects.toMatchObject({ status: 502 });
    await expect(hangmanImage(state)).rejects.toMatchObject({ status: 503 });
    await expect(getRandomWord()).rejects.toMatchObject({ status: 503 });
    expect(get).toHaveBeenCalledTimes(3);
});
