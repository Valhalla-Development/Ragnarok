import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { ChannelType, MessageFlags, PermissionsBitField } from 'discord.js';
import { WordQuiz } from '../src/commands/fun/WordQuiz.js';
import { config } from '../src/config/Config.js';

const originalKey = config.VALHALLA_API_KEY;
afterEach(() => {
    config.VALHALLA_API_KEY = originalKey;
    mock.restore();
});

const clues = [
    'A steep rock face',
    'A home built from twigs',
    'A small still pool',
    'Rising and falling water',
    'A howling animal',
];
const words = ['cliff', 'nest', 'pond', 'tide', 'wolf'];
const seed = 'replay-test';

function deck(count: number) {
    return {
        seed,
        theme: 'nature',
        rounds: clues.slice(0, count).map((clue, index) => {
            const choices = index === 4 ? words.slice(1) : words.slice(0, 4);
            const word = words[index];
            return {
                mode: 'quiz',
                difficulty: 'easy',
                prompt: { clue, choices },
                solution: { word, choice: choices.indexOf(word) + 1 },
            };
        }),
    };
}

let serial = 1000;
async function start(count?: number) {
    config.VALHALLA_API_KEY = 'test';
    const get = spyOn(axios, 'get').mockResolvedValue({ status: 200, data: deck(count ?? 5) });
    const timers = new Map<number, () => Promise<void>>();
    const original = globalThis.setTimeout;
    let now = Date.now();
    spyOn(Date, 'now').mockImplementation(() => now);
    spyOn(globalThis, 'setTimeout').mockImplementation((cb, ms, ...args) => {
        if (ms === 25_000 || ms === 150_000) {
            timers.set(ms, cb);
            return original(() => undefined, ms).unref();
        }
        return original(cb, ms, ...args);
    });

    const id = String(serial++);
    const user = { id };
    const permissions = new PermissionsBitField(PermissionsBitField.Flags.Administrator);
    const channel = {
        id,
        type: ChannelType.GuildText,
        isTextBased: () => true,
        isThread: () => false,
    };
    const guild = { id, members: { me: { permissionsIn: () => permissions } } };
    const displays: { components: { components?: { custom_id: string; label: string }[] }[] }[] =
        [];
    const edit = mock((payload) => {
        expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
        expect(payload.allowedMentions).toEqual({ parse: [] });
        displays.push(payload.components[0].toJSON());
        return Promise.resolve(message);
    });
    const message = { id, guildId: id, channelId: id, edit };
    const slash = {
        user,
        guild,
        channel,
        channelId: id,
        guildId: id,
        appPermissions: permissions,
        memberPermissions: permissions,
        isButton: () => false,
        inGuild: () => true,
        deferReply: mock(() => Promise.resolve()),
        reply: mock(() => Promise.resolve()),
        editReply: edit,
    };
    const command = new WordQuiz();
    await command.wordquiz('nature', 'easy', count, seed, slash);
    const press = (button, player = id) => ({
        ...slash,
        message,
        customId: button.custom_id,
        user: { id: player },
        isButton: () => true,
        deferUpdate: mock(() => Promise.resolve()),
        reply: mock(() => Promise.resolve()),
    });
    const buttons = () => displays.at(-1).components.flatMap((row) => row.components ?? []);
    const text = () => JSON.stringify(displays.at(-1));
    const elapse = (ms: number) => {
        now += ms;
    };
    return { command, slash, displays, get, timers, press, buttons, text, elapse };
}

test('wordquiz defaults to five questions and keeps replay data and the solution key off the board', async () => {
    const { slash, get, command, press, buttons, text } = await start();
    expect(slash.deferReply).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][1].params).toMatchObject({
        mode: 'quiz',
        theme: 'nature',
        difficulty: 'easy',
        count: 5,
        seed,
    });
    expect(text()).toContain('Round 1 of 5');
    expect(text()).toContain(clues[0]);
    expect(text()).not.toContain(clues[1]);
    expect(text()).not.toContain(seed);
    expect(text()).not.toContain('solution');
    expect(
        buttons()
            .slice(0, 4)
            .map((b) => b.label)
    ).toEqual(['A · cliff', 'B · nest', 'C · pond', 'D · tide']);
    const unauthorized = press(buttons()[4], '555');
    await command.onQuizButton(unauthorized);
    expect(unauthorized.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    expect(text()).toContain('Round 1 of 5');
    await command.onQuizButton(press(buttons()[4]));
    expect(text()).toContain('cancelled');
    expect(buttons().map((b) => b.label)).toEqual(['Replay quiz']);
});

test('only one concurrent correct choice scores and old controls cannot answer the new round', async () => {
    const { command, press, buttons, text, displays } = await start(2);
    const [correct, wrong] = buttons();
    const first = press(wrong, '111');
    await command.onQuizButton(first);
    expect(first.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    const second = press(correct, '111');
    await command.onQuizButton(second);
    expect(JSON.stringify(second.reply.mock.calls)).toContain('already guessed');
    expect(displays).toHaveLength(1);

    const winner = press(correct, '222');
    const late = press(correct, '333');
    await Promise.all([command.onQuizButton(winner), command.onQuizButton(late)]);
    expect(winner.deferUpdate).toHaveBeenCalledTimes(1);
    expect(late.reply).toHaveBeenCalledTimes(1);
    expect(displays).toHaveLength(2);
    expect(text()).toContain('Round 2 of 2');
    expect(text()).toContain('<@222> **1**');
    expect(text()).not.toContain(seed);
    await command.onQuizButton(press(wrong, '111'));
    expect(displays).toHaveLength(2);
    await command.onQuizButton(press(buttons()[1], '111'));
    expect(text()).toContain('Tie');
    expect(text()).toContain('Round recap');
    expect(text()).not.toContain(seed);
    expect(buttons()).toHaveLength(1);
});

test('round expiration advances once, and the hard deadline closes an unanswered game', async () => {
    const { command, press, buttons, text, displays, timers, elapse } = await start(3);
    const next = timers.get(25_000);
    elapse(25_001);
    const late = press(buttons()[0]);
    await command.onQuizButton(late);
    expect(late.reply).toHaveBeenCalledTimes(1);
    await next();
    await next();
    expect(text()).toContain('Round 2 of 3');
    expect(text()).toContain('Time ran out');
    expect(displays).toHaveLength(2);
    elapse(150_000);
    await timers.get(150_000)();
    expect(text()).toContain('Time’s up');
    expect(text()).toContain('No points scored');
    await timers.get(25_000)();
    expect(displays).toHaveLength(3);
});

test('the host can replay without a new API request or a carried score', async () => {
    const { command, press, buttons, text, displays, get } = await start(1);
    await command.onQuizButton(press(buttons()[0]));
    expect(text()).toContain('Winner');
    const replay = buttons()[0];
    const other = press(replay, '999');
    await command.onQuizButton(other);
    expect(other.reply).toHaveBeenCalledTimes(1);
    expect(displays).toHaveLength(2);
    await command.onQuizButton(press(replay));
    expect(text()).toContain('Round 1 of 1');
    expect(text()).toContain('No points yet');
    expect(text()).not.toContain(seed);
    expect(get).toHaveBeenCalledTimes(1);
    await command.onQuizButton(press(buttons()[4]));
});

test('only the active message accepts answers, and points accumulate across rounds', async () => {
    const { command, press, buttons, displays, text } = await start();
    const copied = press(buttons()[0]);
    copied.message = { ...copied.message, id: 'other-board' };
    await command.onQuizButton(copied);
    expect(copied.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    expect(displays).toHaveLength(1);
    for (const answer of [0, 1, 2, 3, 3]) {
        await command.onQuizButton(press(buttons()[answer], '200'));
    }
    expect(text()).toContain('Winner · <@200>');
    expect(text()).toContain('<@200> **5**');
    expect(text()).toContain('**5.** A howling animal');
    expect(text()).not.toContain('wolf');
    expect(displays).toHaveLength(6);
});
