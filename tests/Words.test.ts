import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { ChannelType, MessageFlags } from 'discord.js';
import { Crypto } from '../src/commands/fun/Crypto.js';
import { Hangman } from '../src/commands/fun/Hangman.js';
import { Scramble } from '../src/commands/fun/Scramble.js';
import { WOTD } from '../src/commands/fun/WOTD.js';
import { config } from '../src/config/Config.js';
import WOTDModel from '../src/mongo/WOTD.js';
import { log } from '../src/utils/Console.js';
import { scrambleWord } from '../src/utils/Util.js';

const originalKey = config.VALHALLA_API_KEY;
afterEach(() => {
    config.VALHALLA_API_KEY = originalKey;
    mock.restore();
});

function command() {
    const interaction = {
        channel: {
            type: ChannelType.GuildText,
            threads: { create: mock() },
            send: mock(),
        },
        guild: { members: { me: { permissionsIn: () => ({ has: () => true }) } } },
        user: { id: '12', username: 'player' },
        deferred: false,
        deferReply: mock(() => {
            interaction.deferred = true;
            return Promise.resolve();
        }),
        editReply: mock(async () => undefined),
    };
    return interaction;
}

test('Word of the Day parses plain text, stores a single row and reuses it', async () => {
    const interaction = command();
    const get = spyOn(axios, 'get').mockImplementation(() => {
        expect(interaction.deferred).toBe(true);
        return Promise.resolve({
            data: `<div class="word-and-pronunciation"><h2 class="word-header-txt">fjord</h2></div>
            <div class="main-attr">noun</div>
            <div class="wod-definition-container"><p>A <b>narrow</b> inlet.</p><p>// A fjord.</p></div>`,
        });
    });
    const find = spyOn(WOTDModel, 'findOne').mockResolvedValue(null);
    const save = spyOn(WOTDModel, 'findOneAndUpdate').mockImplementation(
        async (_, update) => update.$set
    );
    const wotd = new WOTD();
    await wotd.wotd(interaction);
    expect(get.mock.calls[0][1]).toMatchObject({ timeout: 8000, maxContentLength: 2_000_000 });
    const row = save.mock.calls[0][1].$set;
    expect(row).toMatchObject({
        Word: 'fjord',
        Type: 'noun',
        Definition: 'A narrow inlet.',
        Example: 'A fjord.',
    });
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('A narrow inlet.');
    find.mockResolvedValue(row);
    await wotd.wotd(command());
    expect(get).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
});

test('unexpected daily pages never become cached answers', async () => {
    const interaction = command();
    spyOn(log, 'warn').mockImplementation(() => undefined);
    spyOn(axios, 'get').mockResolvedValue({ data: '<p>Unavailable</p>' });
    spyOn(WOTDModel, 'findOne').mockResolvedValue(null);
    const save = spyOn(WOTDModel, 'findOneAndUpdate').mockResolvedValue(null);
    await new WOTD().wotd(interaction);
    expect(save).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Merriam-Webster');
});

test('word games acknowledge interactions and decline unplayable service results', async () => {
    config.VALHALLA_API_KEY = 'test';
    spyOn(log, 'error').mockImplementation(() => undefined);
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce({ status: 200, data: { word: 'not-playable' } })
        .mockResolvedValueOnce({ status: 200, data: { word: 'aa', definition: [] } });
    const first = command();
    await new Hangman().hangman(undefined, first);
    expect(first.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(first.channel.threads.create).not.toHaveBeenCalled();
    expect(first.editReply).toHaveBeenCalledTimes(1);
    const second = command();
    const permissions = { has: () => true };
    Object.assign(second, {
        guildId: '1',
        channelId: '2',
        appPermissions: permissions,
        memberPermissions: permissions,
        isButton: () => false,
    });
    await new Scramble().scramble(undefined, undefined, undefined, second);
    expect(second.channel.send).not.toHaveBeenCalled();
    expect(second.editReply).toHaveBeenCalledTimes(1);
    expect(get.mock.calls.map(([, o]) => o.timeout)).toEqual([8000, 8000]);
    spyOn(Math, 'random').mockReturnValue(0.999_999);
    expect(scrambleWord('fjord')).not.toBe('fjord');
});

test('concurrent Hangman answers produce a single final board and winner', async () => {
    config.VALHALLA_API_KEY = 'test';
    const interaction = command();
    const callbacks = new Map();
    const collector = {
        on: (event, fn) => callbacks.set(event, fn),
        stop: mock(),
        resetTimer: mock(),
    };
    const board = { edit: mock(async () => board) };
    const thread = {
        send: mock(async () => board),
        createMessageCollector: () => collector,
        setLocked: mock(async () => undefined),
        setArchived: mock(async () => undefined),
    };
    interaction.channel.threads.create.mockResolvedValue(thread);
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce({ status: 200, data: { word: 'fjord' } })
        .mockResolvedValue({
            data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
            headers: { 'content-type': 'image/jpeg' },
        });
    await new Hangman().hangman(undefined, interaction);
    const message = {
        author: interaction.user,
        content: 'fjord',
        react: mock(async () => undefined),
    };
    await Promise.all([callbacks.get('collect')(message), callbacks.get('collect')(message)]);
    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls[2][1].params).not.toHaveProperty('api_key');
    expect(get.mock.calls[2][1].params.showWord).toBe(true);
    expect(board.edit).toHaveBeenCalledWith(expect.objectContaining({ attachments: [] }));
    expect(thread.send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(thread.send.mock.calls[1])).toContain('Winner');
    expect(collector.stop).toHaveBeenCalledTimes(1);
    await callbacks.get('end')([], 'user');
    expect(thread.setArchived).toHaveBeenCalledWith(true);
});

test('missing market fields render as unavailable while zero remains a price', async () => {
    const interaction = command();
    const get = spyOn(axios, 'get').mockResolvedValue({
        data: [{ id: 'bitcoin', symbol: 'btc', current_price: 0, high_24h: null }],
    });
    await new Crypto().crypto('BTC', undefined, interaction);
    expect(get.mock.calls[0][1].timeout).toBe(8000);
    const response = JSON.stringify(interaction.editReply.mock.calls);
    expect(response).toContain('Price: $0');
    expect(response).toContain('High (24h): N/A');
});
