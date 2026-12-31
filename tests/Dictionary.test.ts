import './Environment.js';
import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { ButtonStyle, MessageFlags, SeparatorSpacingSize } from 'discord.js';
import { Dictionary } from '../src/commands/fun/Dictionary.js';
import { WOTD } from '../src/commands/fun/WOTD.js';
import { config } from '../src/config/Config.js';
import WOTDModel from '../src/mongo/WOTD.js';
import { log } from '../src/utils/Console.js';
import { pageSize } from '../src/utils/games/Dictionary.js';

const initialKey = config.VALHALLA_API_KEY;
const initialUri = config.VALHALLA_API_URI;

beforeEach(() => {
    config.VALHALLA_API_KEY = 'test';
    config.VALHALLA_API_URI = 'https://dictionary.invalid/v1';
    spyOn(log, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
    config.VALHALLA_API_KEY = initialKey;
    config.VALHALLA_API_URI = initialUri;
    mock.restore();
});

function command() {
    const handlers = new Map();
    const collector = { on: (event: string, fn: unknown) => handlers.set(event, fn) };
    const message = { createMessageComponentCollector: mock(() => collector) };
    return {
        handlers,
        message,
        user: { id: '1' },
        deferReply: mock(async () => undefined),
        editReply: mock(async () => message),
    };
}

function action(customId: string, value?: string) {
    return {
        customId,
        user: { id: '1' },
        isStringSelectMenu: () => Boolean(value),
        values: [value],
        deferUpdate: mock(async () => undefined),
        editReply: mock(async () => undefined),
        followUp: mock(async () => undefined),
    };
}

const entry = {
    word: 'part-time',
    pronunciation: 'part-time',
    partOfSpeech: 'adjective',
    definition: ['Working fewer hours than usual.', 'For part of the week.'],
};

function response(data: unknown) {
    return { status: 200, headers: {}, data };
}

test('dictionary exact lookup normalizes case and keeps all definitions private', async () => {
    const get = spyOn(axios, 'get').mockResolvedValue(response(entry));
    const interaction = command();
    await new Dictionary().dictionary(' Part-Time ', undefined, undefined, undefined, interaction);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(get.mock.calls[0][0]).toEndWith('/dictionary/part-time');
    const reply = interaction.editReply.mock.calls[0][0];
    expect(reply.allowedMentions).toEqual({ parse: [] });
    for (const text of entry.definition) {
        expect(JSON.stringify(reply.components)).toContain(text);
    }
});

test('invalid or ambiguous filters never reach Valhalla', async () => {
    const get = spyOn(axios, 'get').mockResolvedValue(response(null));
    for (const values of [
        ['book', 'b'],
        ['../bad'],
        ['part--time'],
        [undefined, 'ab/'],
        [undefined, undefined, '.*'],
        [undefined, undefined, undefined, 't1les'],
    ]) {
        const interaction = command();
        await new Dictionary().dictionary(values[0], values[1], values[2], values[3], interaction);
        expect(interaction.editReply.mock.calls[0][0].content).toContain('Use `word` alone');
    }
    expect(get).not.toHaveBeenCalled();
});

test('dictionary combines search filters, rejects stale controls and opens the selected definition', async () => {
    const words = Array.from({ length: pageSize }, (_, i) => `ab${String.fromCharCode(97 + i)}`);
    const total = pageSize + 1;
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce(response({ offset: 0, total, words }))
        .mockResolvedValueOnce(response({ offset: pageSize, total, words: ['abz'] }))
        .mockResolvedValueOnce(response({ ...entry, word: 'abz' }));
    const interaction = command();
    await new Dictionary().dictionary(
        undefined,
        'AB',
        'A__',
        'abcdefghijklmnopqrstuvwxyzab',
        interaction
    );
    const filters = {
        prefix: 'ab',
        pattern: 'a__',
        letters: 'abcdefghijklmnopqrstuvwxyzab',
        limit: pageSize,
    };
    expect(get.mock.calls[0][1].params).toMatchObject({ ...filters, offset: 0 });
    const options = interaction.message.createMessageComponentCollector.mock.calls[0][0];
    expect(options.filter({ customId: 'dict:0:Next', user: { id: '2' } })).toBe(false);
    const collect = interaction.handlers.get('collect');
    const first = action('dict:0:Next');
    await Promise.all([collect(first), collect(action('dict:0:Next'))]);
    expect(first.deferUpdate).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[1][1].params).toMatchObject({ ...filters, offset: pageSize });
    expect(JSON.stringify(first.editReply.mock.calls)).toContain('abz');
    await collect(action('dict:0:pick', 'aba'));
    await collect(action(`dict:${pageSize}:pick`, 'aba'));
    expect(get).toHaveBeenCalledTimes(2);
    const select = action(`dict:${pageSize}:pick`, 'abz');
    await collect(select);
    expect(get.mock.calls[2][0]).toEndWith('/dictionary/abz');
    expect(JSON.stringify(select.editReply.mock.calls)).toContain(entry.definition[0]);
    await interaction.handlers.get('end')();
    const finalPage = JSON.stringify(interaction.editReply.mock.calls.at(-1));
    expect(finalPage).not.toContain('custom_id');
    expect(finalPage).toContain(entry.definition[0]);
});

test('empty searches and invalid pages do not open a collector', async () => {
    spyOn(axios, 'get')
        .mockResolvedValueOnce(response({ offset: 0, total: 0, words: [] }))
        .mockResolvedValueOnce(response({ offset: 1, total: 1, words: ['../bad'] }));
    for (let i = 0; i < 2; i++) {
        const interaction = command();
        await new Dictionary().dictionary(undefined, 't', undefined, undefined, interaction);
        expect(interaction.message.createMessageComponentCollector).not.toHaveBeenCalled();
        expect(interaction.editReply).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(interaction.editReply.mock.calls)).not.toContain('../bad');
    }
});

test('daily entry shows the API reset time and bypasses the legacy cache', async () => {
    const date = new Date().toISOString().slice(0, 10);
    const midnight = Date.parse(`${date}T00:00:00Z`) + 86_400_000;
    const get = spyOn(axios, 'get').mockResolvedValue(
        response({
            date,
            entry: { ...entry, word: 'part' },
            resetAt: new Date(midnight).toISOString(),
        })
    );
    const cache = spyOn(WOTDModel, 'findOne').mockResolvedValue(null);
    const interaction = command();
    await new WOTD().wotd(interaction);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(get.mock.calls[0][0]).toEndWith('/daily');
    expect(get.mock.calls[0][1].params).toEqual({ date });
    expect(cache).not.toHaveBeenCalled();
    const reply = JSON.stringify(interaction.editReply.mock.calls);
    expect(reply).toContain('UTC');
    expect(reply).toContain(`<t:${midnight / 1000}:R>`);
    expect(reply).toContain(entry.definition[0]);
    const [header, divider, definition, bottom, source, links] =
        interaction.editReply.mock.calls[0][0].components[0].toJSON().components;
    expect(header.content).toBe(
        '# ✨ Word of the Day\n> **Part**\n> *[ part-time ]*\n> *adjective*'
    );
    expect(divider.spacing).toBe(SeparatorSpacingSize.Large);
    expect(definition.content).toBe(`## 📘 Definition\n\n>>> *${entry.definition.join('\n')}*`);
    expect(bottom.spacing).toBe(SeparatorSpacingSize.Small);
    expect(source.content).toContain(`Valhalla · ${date} UTC`);
    expect(links.components[0]).toMatchObject({
        label: 'Explore Word of the Day',
        style: ButtonStyle.Link,
        url: 'https://www.merriam-webster.com/dictionary/part',
    });
});

test('older services retain the original example and Merriam-Webster daily link', async () => {
    spyOn(axios, 'get').mockRejectedValue({ response: { status: 404, headers: {} } });
    spyOn(WOTDModel, 'findOne').mockResolvedValue({
        Word: 'ice',
        Definition: 'Frozen water.',
        Example: 'We skated on the ice.',
    });
    const interaction = command();
    await new WOTD().wotd(interaction);
    const reply = JSON.stringify(interaction.editReply.mock.calls);
    expect(reply).toContain('Merriam-Webster');
    expect(reply).toContain('Frozen water.');
    const parts = interaction.editReply.mock.calls[0][0].components[0].toJSON().components;
    expect(parts[0].content).toBe('# ✨ Word of the Day\n> **Ice**');
    expect(parts[3].spacing).toBe(SeparatorSpacingSize.Large);
    expect(parts[4].content).toBe('## 📝 Example\n\n>>> We skated on the ice.');
    expect(parts.at(-1).components[0].url).toBe('https://www.merriam-webster.com/word-of-the-day');
});

test('long or formatted daily definitions stay inside Discord limits', async () => {
    const date = new Date().toISOString().slice(0, 10);
    spyOn(axios, 'get').mockResolvedValue(
        response({
            date,
            entry: { ...entry, definition: ['**untrusted**'.repeat(500)] },
            resetAt: new Date(Date.parse(date) + 86_400_000).toISOString(),
        })
    );
    const interaction = command();
    await new WOTD().wotd(interaction);
    const reply = interaction.editReply.mock.calls[0][0];
    const components = reply.components[0].toJSON().components;
    const text = components.map((part) => part.content).join('');
    expect(reply.allowedMentions).toEqual({ parse: [] });
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).not.toContain('**untrusted**');
    expect(text).toContain('…');
});

test('a disabled dictionary avoids requests and exact lookup misses suggest alternatives', async () => {
    const get = spyOn(axios, 'get').mockRejectedValue({ response: { status: 404, headers: {} } });
    const dictionary = new Dictionary();
    const commandRequest = command();
    config.VALHALLA_API_KEY = '';
    await dictionary.dictionary('absent', undefined, undefined, undefined, commandRequest);
    expect(get).not.toHaveBeenCalled();
    config.VALHALLA_API_KEY = 'test';
    await dictionary.dictionary('absent', undefined, undefined, undefined, commandRequest);
    expect(commandRequest.editReply.mock.calls[1][0].content).toContain('pattern');
});

test('authentication failures and rate limits are private and do not trigger the fallback', async () => {
    config.VALHALLA_API_URI = 'https://dictionary-auth.invalid/v1';
    const get = spyOn(axios, 'get')
        .mockRejectedValueOnce({ response: { status: 401, headers: {} } })
        .mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': '15' } } });
    const cache = spyOn(WOTDModel, 'findOne').mockResolvedValue(null);
    const auth = command();
    const cooldown = command();
    const blocked = command();
    await new WOTD().wotd(auth);
    config.VALHALLA_API_URI = 'https://dictionary-cooldown.invalid/v1';
    await new WOTD().wotd(cooldown);
    await new Dictionary().dictionary('book', undefined, undefined, undefined, blocked);
    expect(cache).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(2);
    expect(auth.editReply.mock.calls[0][0].content).not.toEqual(
        cooldown.editReply.mock.calls[0][0].content
    );
    for (const interaction of [auth, cooldown, blocked]) {
        expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
        expect(interaction.editReply.mock.calls[0][0].content).toBeString();
    }
});
