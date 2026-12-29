import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ChannelType, Collection, PermissionsBitField } from 'discord.js';
import { Config } from '../src/commands/moderation/Config.js';
import { MessageBulkDelete } from '../src/events/MessageBulkDelete.js';
import { MessageDelete } from '../src/events/MessageDelete.js';
import AIConfig from '../src/mongo/AIConfig.js';
import AIHistory from '../src/mongo/AIHistory.js';
import Honeypot from '../src/mongo/Honeypot.js';
import Logging from '../src/mongo/Logging.js';

afterEach(() => mock.restore());

function control() {
    const channel = {
        id: '123',
        name: 'example',
        send: mock(async () => ({ id: '455' })),
        type: ChannelType.GuildText,
    };
    const permissions = new PermissionsBitField(PermissionsBitField.Flags.Administrator);
    const guild = {
        channels: { cache: new Map([[channel.id, channel]]) },
        id: '1',
        members: { me: { permissions, permissionsIn: () => permissions } },
    };
    return {
        channel,
        editReply: mock(),
        guild,
        isChannelSelectMenu: () => true,
        isStringSelectMenu: () => true,
        values: [channel.id],
    };
}

function mockAiSettings() {
    const config = { AllowedChannelIds: ['123'], Enabled: true, PersonaId: 'friendly' };
    spyOn(AIConfig, 'findOne').mockReturnValue({ lean: () => ({ exec: async () => config }) });
    return spyOn(AIConfig, 'findOneAndUpdate').mockReturnValue({ exec: mock() });
}

test('invalid or empty AI channel selections cannot open up the server', async () => {
    const write = mockAiSettings();
    for (const values of [[], ['456'], ['123', '456']]) {
        const interaction = { ...control(), values };
        await new Config().onAiChannelSelect(interaction);
        expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('No changes made');
    }
    expect(write).not.toHaveBeenCalled();
});

test('AI persona changes and clearing history require explicit confirmation', async () => {
    const write = mockAiSettings();
    const remove = spyOn(AIHistory, 'deleteMany');
    const config = new Config();
    const interaction = control();
    await config.onAiPersonaSelect({ ...interaction, values: ['friendly'] });
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Already selected');
    await config.onAiPersonaSelect({ ...interaction, values: ['chaotic'] });
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('cfg:ai:confirm:chaotic');
    await config.onAiDeleteAllHistory(interaction);
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('cfg:ai:confirm:delete');
    await config.onAiHistoryDecision({ ...interaction, customId: 'cfg:ai:cancel' });
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
});

test('failed channel lookups leave existing logging settings intact', async () => {
    spyOn(Logging, 'findOne').mockResolvedValue({ ChannelId: '404' });
    const write = spyOn(Logging, 'findOneAndUpdate');
    const interaction = { ...control(), values: ['logging'] };
    await new Config().onModuleSelect(interaction);
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Unavailable');
    expect(write).not.toHaveBeenCalled();
});

test('honeypot requires confirmation and a posted warning before activation', async () => {
    const config = new Config();
    spyOn(Honeypot, 'findOne').mockResolvedValue({ Mode: 'softban' });
    const write = spyOn(Honeypot, 'findOneAndUpdate').mockResolvedValue(null);
    const interaction = { ...control(), customId: 'cfg:honeypot:arm:123:softban' };
    await config.onHoneypotChannel(interaction);
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain(interaction.customId);
    expect(interaction.channel.send).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    interaction.channel.send.mockRejectedValueOnce(new Error('denied'));
    await config.onHoneypotDecision(interaction);
    expect(write).not.toHaveBeenCalled();
    await config.onHoneypotDecision({ ...interaction, customId: 'cfg:honeypot:arm:123:ban' });
    expect(write).not.toHaveBeenCalled();
    await config.onHoneypotDecision(interaction);
    expect(write.mock.calls[0][1].$set).toEqual({ ChannelId: '123', WarningMessageId: '455' });
});

test('a missing honeypot warning prevents a switch to permanent bans', async () => {
    spyOn(Honeypot, 'findOne').mockResolvedValue({
        ChannelId: '123',
        WarningMessageId: '455',
        Mode: 'softban',
    });
    const write = spyOn(Honeypot, 'findOneAndUpdate');
    const interaction = { ...control(), values: ['ban'] };
    await new Config().onHoneypotMode(interaction);
    expect(write).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Mode unchanged');
});

test('warning deletion only pauses the matching channel and message, including partial bulk deletes', async () => {
    const update = spyOn(Honeypot, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    spyOn(Logging, 'findOne').mockResolvedValue(null);
    const { guild } = control();
    const message = { id: '455', guild, guildId: guild.id, channelId: '123' };
    await new MessageDelete().onMessageDelete([message]);
    const messages = new Collection([
        ['455', message],
        ['456', { ...message, id: '456' }],
    ]);
    await new MessageBulkDelete().onMessageDelete([messages], {
        guilds: { cache: new Map([[guild.id, guild]]) },
    });
    expect(update.mock.calls.map(([filter]) => filter)).toEqual([
        { GuildId: '1', ChannelId: '123', WarningMessageId: { $in: ['455'] } },
        { GuildId: '1', ChannelId: '123', WarningMessageId: { $in: ['455', '456'] } },
    ]);
});
