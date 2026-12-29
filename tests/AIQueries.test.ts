import './Environment.js';
import { Queries } from '../src/commands/miscellaneous/Queries.js';
import { config } from '../src/config/Config.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { MessageFlags } from 'discord.js';
import AIConfig from '../src/mongo/AIConfig.js';
import AIHistory from '../src/mongo/AIHistory.js';
import AIUser from '../src/mongo/AIUser.js';

afterEach(() => mock.restore());

function query(value: unknown) {
    return {
        exec: async () => value,
        lean() {
            return this;
        },
    };
}

function panel(customId = '') {
    return {
        customId,
        deferReply: mock(),
        deferUpdate: mock(),
        editReply: mock(),
        guildId: '3',
        member: { roles: [] as string[] },
        reply: mock(),
        user: { displayName: 'Member', id: '1' },
    };
}

test('/queries offers a private persona picker before the first query', async () => {
    spyOn(AIUser, 'findOne').mockReturnValue(query(null));
    spyOn(AIConfig, 'findOne').mockReturnValue(query(null));
    const interaction = panel();
    await new Queries().queries(undefined, interaction);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const response = JSON.stringify(interaction.editReply.mock.calls[0]);
    expect(response).toContain('aiq:persona:1');
    expect(response).toContain('Friendly');
    expect(response).toContain(`${config.MAX_AI_QUERIES_LIMIT}/${config.MAX_AI_QUERIES_LIMIT}`);
});

test('reset history keeps a standard panel and cannot expose staff actions', async () => {
    spyOn(AIUser, 'findOne').mockReturnValue(
        query({ Expiration: Date.now() - 1, QueriesRemaining: 1 })
    );
    spyOn(AIConfig, 'findOne').mockReturnValue(query(null));
    const clear = spyOn(AIHistory, 'deleteMany').mockReturnValue(query({ deletedCount: 0 }));
    const interaction = panel('aiq:reset-history:1:1');
    await new Queries().onAction(interaction);
    expect(clear).toHaveBeenCalledTimes(1);
    const filter = clear.mock.calls[0][0];
    expect(filter.$or[0].Key).toBe('user:1');
    expect(filter.$or[1].Key.test('group:guild_2_thread_3_user:1')).toBe(true);
    expect(filter.$or[1].Key.test('group:guild_2_thread_3_user:11')).toBe(false);
    const response = JSON.stringify(interaction.editReply.mock.calls[0]);
    expect(response).toContain('aiq:persona:1');
    expect(response).toContain('aiq:reset-history:1:1');
    expect(response).not.toContain('Reset Cooldown');
    expect(response).not.toContain('aiq:blacklist');
    expect(response).not.toContain('Cooldown Reset');
});

test('stale, foreign and privileged controls are rejected before any mutation', async () => {
    const update = spyOn(AIUser, 'findOneAndUpdate').mockReturnValue(query(null));
    const clear = spyOn(AIHistory, 'deleteMany').mockReturnValue(query({ deletedCount: 0 }));
    for (const id of [
        'reset:1:1',
        'blacklist:1:1',
        'unblacklist:1:1',
        'whitelist:1:1',
        'reset-history:1:2',
        'reset-history:2:1',
    ]) {
        const interaction = panel(`aiq:${id}`);
        await new Queries().onAction(interaction);
        expect(interaction.reply).toHaveBeenCalledTimes(1);
        expect(interaction.deferUpdate).not.toHaveBeenCalled();
    }
    expect(update).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
});

test('reselecting the current persona keeps history', async () => {
    spyOn(AIUser, 'findOne').mockReturnValue(query({ PersonaId: 'friendly' }));
    const clear = spyOn(AIHistory, 'deleteMany').mockReturnValue(query({ deletedCount: 0 }));
    const interaction = {
        ...panel('aiq:persona:1'),
        isStringSelectMenu: () => true,
        values: ['friendly'],
    };
    await new Queries().onPersonaSelect(interaction);
    expect(clear).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.editReply.mock.calls[0])).toContain('history was kept');
});

test('a former staff member cannot keep using an old staff panel', async () => {
    const staffRole = '12345';
    config.AI_STAFF_ROLE_IDS.push(staffRole);
    try {
        spyOn(AIUser, 'findOne').mockReturnValue(query(null));
        const interaction = panel('aiq:reset:1:2');
        const commands = new Queries();
        interaction.member.roles.push(staffRole);
        await commands.queries({ id: '2', displayName: 'Target' }, interaction);
        expect(JSON.stringify(interaction.editReply.mock.calls[0])).toContain(interaction.customId);
        interaction.member.roles.pop();
        await commands.onAction(interaction);
        expect(interaction.reply).toHaveBeenCalledTimes(1);
        expect(interaction.deferUpdate).not.toHaveBeenCalled();
    } finally {
        config.AI_STAFF_ROLE_IDS.pop();
    }
});
