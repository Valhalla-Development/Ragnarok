import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ChannelType, ComponentType, SeparatorSpacingSize } from 'discord.js';
import { Leader } from '../src/commands/fun/Leader.js';
import { LevelCommand } from '../src/commands/fun/Level.js';
import { LevelContext } from '../src/context/Level.js';
import Balance from '../src/mongo/Balance.js';
import Level from '../src/mongo/Level.js';
import LevelConfig from '../src/mongo/LevelConfig.js';
import { log } from '../src/utils/Console.js';
import { updateLevel } from '../src/utils/Util.js';

afterEach(() => mock.restore());

function post(guildId: string) {
    return {
        author: { id: 'player' },
        channel: { type: ChannelType.GuildText },
        guild: { id: guildId },
    };
}

test('simultaneous posts share a cooldown in one guild and earn separately in another', async () => {
    const read = spyOn(LevelConfig, 'exists');
    const xp = spyOn(Level, 'findOneAndUpdate').mockReturnValue({ exec: async () => ({ Xp: 20 }) });
    const pay = spyOn(Balance.collection, 'updateOne').mockResolvedValue({});
    await Promise.all([updateLevel(post('a')), updateLevel(post('a')), updateLevel(post('b'))]);
    expect(xp.mock.calls.map(([filter]) => filter.IdJoined)).toEqual(['player-a', 'player-b']);
    expect(pay).toHaveBeenCalledTimes(2);
    expect(read).not.toHaveBeenCalled();
});

test('a failed XP write releases its reservation, a failed payout does not duplicate XP', async () => {
    spyOn(log, 'error').mockImplementation(() => undefined);
    const xp = spyOn(Level, 'findOneAndUpdate')
        .mockReturnValueOnce({
            exec: () => {
                throw new Error('db offline');
            },
        })
        .mockReturnValue({ exec: async () => ({ Xp: 20 }) });
    spyOn(Balance.collection, 'updateOne').mockRejectedValue(new Error('payout unavailable'));
    for (let index = 0; index < 3; index++) {
        await updateLevel(post('c'));
    }
    expect(xp).toHaveBeenCalledTimes(2);
});

test('slash and context cards render matching PNGs with rank and XP descriptions', async () => {
    spyOn(Level, 'findOne').mockResolvedValue({ Level: 1, Xp: 120 });
    const count = spyOn(Level, 'countDocuments').mockResolvedValue(3);
    const member = {
        id: '123',
        displayName: 'Tester',
        displayHexColor: '#abcdef',
        user: {
            displayName: 'Tester',
            discriminator: '0',
            displayAvatarURL: () => 'assets/canvas/images/Level.png',
        },
    };
    const interaction = {
        deferReply: mock(async () => undefined),
        guild: { id: '456' },
        targetMember: member,
        editReply: mock(async () => undefined),
    };
    await new LevelCommand().level(member, interaction);
    await new LevelContext().levelContext(interaction);
    expect(count).toHaveBeenCalledWith({
        GuildId: '456',
        $or: [{ Xp: { $gt: 120 } }, { Xp: 120, UserId: { $lt: '123' } }],
    });
    expect(interaction.editReply).toHaveBeenCalledTimes(2);
    for (const [reply] of interaction.editReply.mock.calls) {
        const image = reply.files[0];
        expect(image.attachment.toString('ascii', 1, 4)).toBe('PNG');
        expect(image.description).toContain('Rank #4 · Level 1 · 120 XP');
    }
});

test('mine opens the right XP page, navigation cannot ping or be hijacked and expires disabled', async () => {
    spyOn(LevelConfig, 'exists').mockResolvedValue(null);
    spyOn(Level, 'countDocuments').mockResolvedValueOnce(28).mockResolvedValueOnce(11);
    spyOn(Level, 'findOne').mockReturnValue({ lean: async () => ({ Xp: 1234 }) });
    const query = {
        sort: mock(() => query),
        skip: mock(() => query),
        limit: mock(() => query),
        lean: async () => [
            { UserId: '111', Level: 5, Xp: 1234 },
            { UserId: '123', Level: 5, Xp: 1234 },
        ],
    };
    const find = spyOn(Level, 'find').mockReturnValue(query);
    const callbacks = new Map();
    const collector = {
        on: (event, handler) => callbacks.set(event, handler),
        resetTimer: mock(() => undefined),
    };
    const message = {
        createMessageComponentCollector: () => collector,
        edit: mock(async () => undefined),
        fetch: async () => message,
        components: [],
    };
    const edit = mock((payload) => {
        message.components = payload.components;
        return message;
    });
    const user = { id: '123' };
    const command = {
        guild: { id: '456' },
        user,
        isButton: () => false,
        deferred: true,
        deferReply: async () => undefined,
        editReply: edit,
    };
    await new Leader().leader(true, command);
    expect(query.skip).toHaveBeenCalledWith(10);
    expect(query.limit).toHaveBeenCalledWith(10);
    const [header, divider, rows, count] = message.components[0].toJSON().components;
    expect(header.content).toBe('# 🏆 Leaderboard\n\n> Page: 2/3');
    expect(divider).toMatchObject({
        type: ComponentType.Separator,
        spacing: SeparatorSpacingSize.Small,
    });
    expect(rows.content).toBe(
        '🔹 **#11** <@111>\n\u3000\u3000📊 Level `5` • ⚡ XP `1,234`\n\n' +
            '🔹 **#12** <@123> **(you)**\n\u3000\u3000📊 Level `5` • ⚡ XP `1,234`'
    );
    expect(count.content).toBe('-# 28 ranked');
    expect(edit.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
    const buttons = () => message.components[0].toJSON().components.at(-1).components;
    const click = {
        user,
        customId: buttons()[2].custom_id,
        editReply: edit,
        deferUpdate: mock(async () => undefined),
        reply: mock(async () => undefined),
    };
    await callbacks.get('collect')({ ...click, user: { id: 'another' } });
    expect(click.reply).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledTimes(1);
    await callbacks.get('collect')(click);
    expect(query.skip).toHaveBeenCalledWith(20);
    expect(buttons()[0].disabled).toBe(false);
    await callbacks.get('collect')({ ...click, customId: buttons()[1].custom_id });
    const first = message.components[0].toJSON().components;
    expect(first[0].content).toBe('# 🏆 Leaderboard\n\n> Page: 1/3');
    expect(first[2].content).toStartWith('🥇 **#1** <@111>\n');
    expect(first[2].content).toContain('\n\n🥈 **#2** <@123> **(you)**\n');
    await callbacks.get('end')();
    expect(message.edit).toHaveBeenCalledTimes(1);
    expect(buttons().every((button) => button.disabled)).toBe(true);
    expect(find).toHaveBeenCalledTimes(3);
});
