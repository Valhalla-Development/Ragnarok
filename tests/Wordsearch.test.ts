import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import {
    ChannelType,
    ComponentType,
    type ContainerBuilder,
    MessageFlags,
    PermissionsBitField,
} from 'discord.js';
import { Wordsearch } from '../src/commands/fun/Wordsearch.js';
import { config } from '../src/config/Config.js';
import { log } from '../src/utils/Console.js';

afterEach(() => {
    mock.restore();
    config.VALHALLA_API_KEY = '';
});

const seed = 'campfire-19';
const rows = [
    'WQQQQQQQQQ',
    'QOQQQQQQQQ',
    'QQLQQQQQQQ',
    'QQQFQQQQQQ',
    'CLIFFQQQQQ',
    'QQQQQQPQQQ',
    'QQQQQQOTQQ',
    'QQQQQQNIQQ',
    'QQQQQQDDQQ',
    'TSENQQQEQQ',
];
const clues = [
    { clue: 'Howls with its pack', length: 4 },
    { clue: 'A steep rock face', length: 5 },
    { clue: 'A small body of still water', length: 4 },
    { clue: 'Home made from twigs', length: 4 },
    { clue: 'The rise and fall of the sea', length: 4 },
];
const placements = [
    { word: 'wolf', start: { column: 1, row: 1 }, end: { column: 4, row: 4 } },
    { word: 'cliff', start: { column: 1, row: 5 }, end: { column: 5, row: 5 } },
    { word: 'pond', start: { column: 7, row: 6 }, end: { column: 7, row: 9 } },
    { word: 'nest', start: { column: 4, row: 10 }, end: { column: 1, row: 10 } },
    { word: 'tide', start: { column: 8, row: 7 }, end: { column: 8, row: 10 } },
];

type Payload = {
    components: ContainerBuilder[];
    flags: number;
    allowedMentions: { parse: string[] };
};

async function start(channelId: string) {
    config.VALHALLA_API_KEY = 'test-only';
    const command = new Wordsearch();
    const request = spyOn(axios, 'get').mockResolvedValue({
        data: { prompt: { clues, rows }, solution: { placements }, seed, theme: 'nature' },
    });
    const frames: Payload[] = [];
    const permissions = new PermissionsBitField(PermissionsBitField.Flags.Administrator);
    const guild = { id: '90', members: { me: { permissions, permissionsIn: () => permissions } } };
    const channel = {
        id: channelId,
        guild,
        type: ChannelType.GuildText,
        isTextBased: () => true,
        permissionsFor: () => permissions,
    };
    const message = {
        channelId,
        guildId: guild.id,
        id: `99${channelId}`,
        edit: mock(async (payload: Payload) => {
            frames.push(payload);
            return message;
        }),
    };
    function interaction(customId = '', userId = channelId) {
        return {
            appPermissions: permissions,
            memberPermissions: permissions,
            channel,
            channelId,
            customId,
            guild,
            guildId: guild.id,
            user: { id: userId },
            message: customId ? message : null,
            isButton: () => Boolean(customId) && !customId.includes(':guess:'),
            isFromMessage: () => true,
            inGuild: () => true,
            inCachedGuild: () => true,
            deferred: false,
            async deferReply() {
                this.deferred = true;
            },
            deferUpdate: mock(async () => {}),
            editReply: message.edit,
            reply: mock(async () => {}),
            showModal: mock(async () => {}),
        };
    }
    await command.wordsearch('nature', 'easy', 5, seed, interaction());
    const frame = () => frames.at(-1)!.components[0]!.toJSON();
    const button = (label: string) => {
        const row = frame().components.at(-1);
        if (row?.type !== ComponentType.ActionRow) {
            throw new Error('Missing controls');
        }
        const item = row.components.find(
            (candidate) => candidate.type === ComponentType.Button && candidate.label === label
        );
        if (!item || !('custom_id' in item)) {
            throw new Error(`Missing ${label} button`);
        }
        return item.custom_id;
    };
    const answer = interaction(button('Answer'), '77');
    await command.button(answer);
    const modal = answer.showModal.mock.calls[0][0].toJSON();
    function submit(input: string, player = '77') {
        return {
            ...interaction(modal.custom_id, player),
            fields: { getTextInputValue: (name: string) => (name === 'guess' ? input : '') },
        };
    }
    return { button, command, frame, frames, interaction, modal, request, submit };
}

test('the public grid and mobile answer modal show aligned coordinates without a solution or seed', async () => {
    const { frame, frames, modal, request } = await start('101');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toContain('/games/grid');
    expect(request.mock.calls[0][1].params).toEqual({
        theme: 'nature',
        difficulty: 'easy',
        count: 5,
        seed,
    });
    expect(frames[0].flags).toBe(MessageFlags.IsComponentsV2);
    expect(frames[0].allowedMentions).toEqual({ parse: [] });
    expect(JSON.stringify(frame())).toContain('Howls with its pack');
    expect(JSON.stringify(frame())).toContain('0/5');
    for (const view of [frame(), modal]) {
        const json = JSON.stringify(view);
        expect(json).toContain('A B C D E F G H I J');
        expect(json).toContain('10 T S E N Q Q Q E Q Q');
        expect(json).not.toContain(seed);
        for (const placement of placements) {
            expect(json.toLowerCase()).not.toContain(placement.word);
        }
    }
    expect(modal.components.at(-1).component.custom_id).toBe('guess');
});

test('invalid guesses stay private and duplicate guesses award only the first solver', async () => {
    const { command, submit, frames, frame } = await start('102');
    for (const input of ['J0-A10', 'wolf!', 'D4-X1', 'J9 A9', '   ']) {
        const wrong = submit(input);
        await command.guess(wrong);
        expect(wrong.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    }
    expect(frames).toHaveLength(1);
    const first = submit('D4 - a1', '11');
    const second = submit('WoLf', '22');
    await Promise.all([command.guess(first), command.guess(second)]);
    expect(first.deferUpdate).toHaveBeenCalledTimes(1);
    expect(second.reply.mock.calls[0][0].content).toContain('already solved');
    expect(frames).toHaveLength(2);
    const progress = JSON.stringify(frame());
    expect(progress).toContain('1/5');
    expect(progress).toContain('<@11> **1**');
    expect(progress).not.toContain('<@22>');
    expect(progress.toLowerCase()).not.toContain('wolf');
    expect(progress).not.toContain(seed);
});

test('words, diagonals and row 10 coordinates count once and finish with a shared scoreboard', async () => {
    const { command, submit, frame, frames } = await start('103');
    await command.guess(submit('  WoLf ', '11'));
    await command.guess(submit('A5-E5', '22'));
    await command.guess(submit('g9 to g6', '11'));
    const before = frames.length;
    await Promise.all([
        command.guess(submit('A10 D10', '22')),
        command.guess(submit('h7:h10', '11')),
    ]);
    const result = JSON.stringify(frame());
    expect(result).toContain('All words found!');
    expect(result).toContain('5/5');
    expect(result).not.toContain('D10 → A10');
    expect(result).toContain('<@11> **3**');
    expect(result).toContain('<@22> **2**');
    expect(result).toContain('Replay');
    expect(result).not.toContain(seed);
    expect(frames).toHaveLength(before + 1);
    const late = submit('tide');
    await command.guess(late);
    expect(late.reply).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(before + 1);
});

test('only the host may cancel or replay, and a rematch has fresh controls and no points', async () => {
    const { command, submit, button, frame, interaction, request } = await start('104');
    const oldButton = button('Answer');
    const cancel = button('Cancel');
    const stranger = interaction(cancel, '55');
    await command.button(stranger);
    expect(stranger.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    await command.guess(submit('cliff'));
    await command.button(interaction(cancel));
    expect(JSON.stringify(frame())).toContain('Cancelled by the host');
    const replay = button('Replay');
    const outsider = interaction(replay, '55');
    await command.button(outsider);
    expect(outsider.reply).toHaveBeenCalledTimes(1);
    await command.button(interaction(replay));
    expect(request).toHaveBeenCalledTimes(1);
    expect(button('Answer')).not.toBe(oldButton);
    expect(JSON.stringify(frame())).toContain('0/5');
    expect(JSON.stringify(frame())).not.toContain(seed);
    const stale = submit('wolf');
    await command.guess(stale);
    expect(stale.reply).toHaveBeenCalledTimes(1);
});

test('a modal submitted after five minutes cannot score', async () => {
    const timers = spyOn(globalThis, 'setTimeout');
    const { command, frame, submit } = await start('105');
    const close = timers.mock.calls.find(([, delay]) => delay && delay > 290_000)?.[0];
    const after = Date.now() + 301_000;
    spyOn(Date, 'now').mockReturnValue(after);
    const late = submit('wolf');
    await command.guess(late);
    expect(late.reply).toHaveBeenCalledTimes(1);
    await close?.();
    const result = JSON.stringify(frame());
    expect(result).toContain("Time's up");
    expect(result).toContain('0/5');
    expect(result).toContain('Team recap');
    expect(result).not.toContain(seed);
    for (const placement of placements) expect(result.toLowerCase()).not.toContain(placement.word);
});

test('a failed acknowledgement cannot strand a cancelled board or allow a racing guess', async () => {
    const { command, button, frame, frames, interaction, submit } = await start('106');
    const warning = spyOn(log, 'warn').mockImplementation(() => {});
    const cancel = interaction(button('Cancel'));
    cancel.deferUpdate.mockRejectedValueOnce(new Error('Discord timeout'));
    const racing = submit('wolf');
    await Promise.all([command.button(cancel), command.guess(racing)]);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(racing.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    expect(frames).toHaveLength(2);
    const result = JSON.stringify(frame());
    expect(result).toContain('Cancelled by the host');
    expect(result).toContain('0/5');
    expect(result).toContain('Replay');
});

test('deleting a live game board releases the channel even if the 5 minute timer is still running', async () => {
    const { MessageDelete } = await import('../src/events/MessageDelete.js');
    const { command, button, interaction, request, frames } = await start('145');
    const launch = () => command.wordsearch('nature', 'easy', 5, seed, interaction('', 'other'));
    const old = interaction(button('Answer'));
    await launch();
    expect(request).toHaveBeenCalledTimes(1);
    await new MessageDelete().onMessageDelete([old.message]);
    await command.button(old);
    expect(old.reply).toHaveBeenCalledTimes(1);
    await launch();
    expect(request).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(2);
    const restricted = interaction(button('Answer'));
    restricted.memberPermissions = new PermissionsBitField();
    await command.button(restricted);
    expect(restricted.showModal).not.toHaveBeenCalled();
    expect(restricted.reply).toHaveBeenCalledTimes(1);
});
