import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { ButtonStyle, ChannelType, MessageFlags, SeparatorSpacingSize } from 'discord.js';
import { Scramble } from '../src/commands/fun/Scramble.js';
import { config } from '../src/config/Config.js';

const originalKey = config.VALHALLA_API_KEY;
afterEach(() => {
    config.VALHALLA_API_KEY = originalKey;
    mock.restore();
});
const pack = {
    seed: 'campfire',
    theme: 'nature',
    rounds: [
        {
            difficulty: 'easy',
            mode: 'scramble',
            prompt: { clue: 'A howling animal', scrambled: 'fwol' },
            solution: { word: 'wolf' },
        },
    ],
};

function setup() {
    config.VALHALLA_API_KEY = 'test';
    const game = new Scramble();
    const frames: unknown[] = [];
    const message = {
        id: '111',
        edit: mock((payload) => {
            frames.push(payload);
            return Promise.resolve(message);
        }),
    };
    const permissions = { has: () => true };
    const click = (customId = '', id = '1') => ({
        customId,
        guildId: '2',
        channelId: '3',
        channel: { type: ChannelType.GuildText },
        user: { id },
        message,
        appPermissions: permissions,
        memberPermissions: permissions,
        isButton: () => Boolean(customId),
        reply: mock(() => Promise.resolve()),
        deferReply: mock(() => Promise.resolve()),
        editReply: message.edit,
        deferUpdate: mock(() => Promise.resolve()),
        showModal: mock(() => Promise.resolve()),
    });
    const json = () => JSON.stringify(frames.at(-1));
    const button = (action: string) =>
        json().match(new RegExp(`scramble:[a-f0-9]{16}:${action}`))?.[0];
    return { game, frames, click, json, button };
}

test('a seeded race hides the word, accepts one winner and replays without refetching', async () => {
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce({ data: pack })
        .mockResolvedValueOnce({
            data: {
                word: 'wolf',
                pronunciation: 'wolf',
                partOfSpeech: 'noun',
                definition: ['A wild canine.', 'A pack hunter.'],
            },
        });
    const { game, frames, click, json, button } = setup();
    await game.scramble('Nature', 'easy', 'campfire', click());
    expect(get.mock.calls[0][1].params).toEqual({
        theme: 'nature',
        difficulty: 'easy',
        seed: 'campfire',
        mode: 'scramble',
        count: 1,
    });
    const live = JSON.parse(json()).components[0];
    const [title, first, prompt, second, actions] = live.components;
    expect(live.accent_color).toBeUndefined();
    expect(title.content).toBe('## 🔀 Scramble');
    expect(first.spacing).toBe(SeparatorSpacingSize.Small);
    expect(second).toEqual(first);
    expect(prompt.content).toStartWith('**Scrambled:** `fwol`');
    expect(prompt.content).toContain('A howling animal');
    expect(prompt.content).toContain('Click **Answer** to submit your guess.');
    expect(actions.components[0]).toMatchObject({ label: 'Answer', style: ButtonStyle.Success });
    expect(get).toHaveBeenCalledTimes(1);
    expect(json()).not.toContain('wolf');
    expect(json()).not.toContain('campfire');
    const shuffle = click(button('shuffle'), '42');
    await game.buttonClicked(shuffle);
    expect(shuffle.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    const guess = click(button('guess'), '42');
    await game.buttonClicked(guess);
    const modal = guess.showModal.mock.calls[0][0].toJSON();
    expect(JSON.stringify(modal)).not.toContain('wolf');
    const submit = (value: string, id: string) => ({
        ...click(modal.custom_id, id),
        fields: { getTextInputValue: () => value },
    });
    const bad = submit('nope', '42');
    await game.handleModalSubmit(bad);
    expect(bad.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    const other = submit('wolf', '43');
    await Promise.all([
        game.handleModalSubmit(submit(' WOLF ', '42')),
        game.handleModalSubmit(other),
    ]);
    expect(json()).toContain('<@42>');
    expect(json()).not.toContain('<@43>');
    expect(frames).toHaveLength(2);
    expect(get.mock.calls[1][0]).toEndWith('/dictionary/wolf');
    const [winner, top, details, middle, definition, bottom, controls] = JSON.parse(json())
        .components[0].components;
    expect(winner.content).toBe(
        '# 🏆 Scramble Winner\n\n> Solved by: <@42>\n> Scrambled: `fwol`\n> Answer: **Wolf**'
    );
    expect(top.spacing).toBe(SeparatorSpacingSize.Large);
    expect(details.content).toBe('## 📖 Word Details\n> **Wolf**\n> *[ wolf ]*\n> *noun*');
    expect(middle).toEqual(top);
    expect(definition.content).toBe('## 📘 Definition\n\n>>> *A wild canine.\nA pack hunter.*');
    expect(bottom.spacing).toBe(SeparatorSpacingSize.Small);
    expect(controls.components[0]).toMatchObject({
        label: 'Explore this word',
        style: ButtonStyle.Link,
        url: 'https://www.merriam-webster.com/dictionary/wolf',
    });
    const replay = click(button('replay'));
    await game.buttonClicked(replay);
    expect(replay.deferUpdate).toHaveBeenCalledTimes(1);
    expect(replay.deferReply).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(2);
    expect(json().toLowerCase()).not.toContain('wolf');
    expect(json()).not.toContain('canine');
    expect(json()).not.toContain('<@42>');
    expect(button('guess')).not.toBe(guess.customId);
    await game.handleModalSubmit(submit('wolf', '43'));
    expect(frames).toHaveLength(3);
    await game.handleModalSubmit({
        ...click(button('guess').replace(':guess', ':submit'), '43'),
        fields: { getTextInputValue: () => 'wolf' },
    });
    expect(json()).toContain('Solved by: <@43>');
    expect(json()).toContain('A wild canine.');
    expect(get).toHaveBeenCalledTimes(2);
});

test('a timeout reveals legacy word details without another request', async () => {
    const timers = spyOn(globalThis, 'setTimeout');
    const get = spyOn(axios, 'get')
        .mockRejectedValueOnce({ response: { status: 404 } })
        .mockResolvedValueOnce({
            data: {
                word: 'fjord',
                pronunciation: 'fyord',
                partOfSpeech: 'noun',
                definition: ['A narrow inlet.'],
            },
        });
    const { game, click, json, button } = setup();
    await game.scramble(undefined, undefined, undefined, click());
    expect(json()).not.toContain('inlet');
    const end = timers.mock.calls.find(([, delay]) => delay && delay > 170_000)?.[0];
    await end?.();
    expect(json()).toContain("Time's up");
    expect(json()).toContain('Answer: **Fjord**');
    expect(json()).toContain('A narrow inlet.');
    expect(json()).toContain('fyord');
    expect(button('replay')).toBeDefined();
    expect(get).toHaveBeenCalledTimes(2);
});

test('a dictionary outage cannot erase a result or leave a board active', async () => {
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce({ data: pack })
        .mockRejectedValueOnce(new Error('lookup timed out'));
    const { game, click, json, button } = setup();
    await game.scramble('nature', 'easy', 'campfire', click());
    await game.handleModalSubmit({
        ...click(button('guess').replace(':guess', ':submit')),
        fields: { getTextInputValue: () => 'wolf' },
    });
    expect(get).toHaveBeenCalledTimes(2);
    expect(json()).toContain('Answer: **Wolf**');
    expect(json()).toContain('A howling animal');
    expect(json()).toContain('Explore this word');
    expect(json()).not.toContain('lookup timed out');
    expect(button('guess')).toBeUndefined();
    expect(button('replay')).toBeDefined();
});

test('plain Scramble falls back to a playable legacy entry and only its host can cancel', async () => {
    const get = spyOn(axios, 'get')
        .mockRejectedValueOnce({ response: { status: 404 } })
        .mockResolvedValueOnce({ data: { word: 'fjord', definition: ['An inlet.'] } });
    const { game, click, json, button } = setup();
    await game.scramble(undefined, undefined, undefined, click());
    expect(get.mock.calls[1][0]).toEndWith('/wordEnhanced');
    expect(json()).toContain('Classic');
    expect(json()).not.toContain('fjord');
    const cancel = button('cancel');
    const other = click(cancel, '43');
    await game.buttonClicked(other);
    expect(other.reply).toHaveBeenCalledTimes(1);
    await game.buttonClicked(click(cancel));
    expect(json()).toContain('Cancelled by the host');
    expect(json()).not.toContain('fjord');
});

test('configured games never silently discard settings or send invalid seeds', async () => {
    const get = spyOn(axios, 'get').mockRejectedValue({ response: { status: 404 } });
    const { game, click, json } = setup();
    await game.scramble(undefined, undefined, 'bad seed', click());
    expect(get).not.toHaveBeenCalled();
    expect(json()).toContain('seed');
    await game.scramble('nature', undefined, undefined, click('', '4'));
    expect(json()).toContain('v1.3.0');
    expect(get).toHaveBeenCalledTimes(1);
});
