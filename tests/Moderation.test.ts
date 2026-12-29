import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ChannelType, Collection, MessageFlags, PermissionsBitField } from 'discord.js';
import { AddRole } from '../src/commands/moderation/AddRole.js';
import { Ban } from '../src/commands/moderation/Ban.js';
import { Kick } from '../src/commands/moderation/Kick.js';
import { Nuke } from '../src/commands/moderation/Nuke.js';
import { Purge } from '../src/commands/moderation/Purge.js';
import { Say } from '../src/commands/moderation/Say.js';
import { Sudo } from '../src/commands/moderation/Sudo.js';
import { BotHasPerm } from '../src/guards/BotHasPerm.js';
import { UserHasPerm } from '../src/guards/UserHasPerm.js';
import Logging from '../src/mongo/Logging.js';

afterEach(() => mock.restore());

function command() {
    return {
        deferred: false,
        async deferReply() {
            this.deferred = true;
        },
        editReply: mock(),
        guild: { id: '1', members: { ban: mock(), kick: mock() }, name: 'Server' },
        id: '123',
        inCachedGuild: () => true,
        member: { roles: { highest: { comparePositionTo: () => 1 } } },
        reply: mock(),
        user: { id: '2' },
    };
}

function member() {
    return {
        bannable: true,
        id: '3',
        kickable: true,
        permissions: new PermissionsBitField(),
        roles: { highest: {} },
        send: mock(),
        user: { tag: 'Member', displayAvatarURL: () => 'https://example.org/icon.png' },
    };
}

test('guards check current channel permissions before running a command', async () => {
    const permissions = [PermissionsBitField.Flags.ManageMessages];
    const missing = new PermissionsBitField();
    const interaction = { ...command(), appPermissions: missing, memberPermissions: missing };
    const next = mock();
    await UserHasPerm(permissions)(interaction, {}, next, {});
    await BotHasPerm(permissions)(interaction, {}, next, {});
    expect(next).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(2);
    missing.add(permissions);
    await UserHasPerm(permissions)(interaction, {}, next, {});
    await BotHasPerm(permissions)(interaction, {}, next, {});
    expect(next).toHaveBeenCalledTimes(2);
});

test('a rejected kick never sends a removal notice or records success', async () => {
    const interaction = command();
    const user = member();
    const logging = spyOn(Logging, 'findOne').mockResolvedValue(null);
    interaction.guild.members.kick.mockRejectedValue(new Error('denied'));
    await new Kick().kick(user, undefined, interaction, {});
    expect(interaction.deferred).toBe(true);
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Kick failed');
    expect(user.send).not.toHaveBeenCalled();
    expect(logging).not.toHaveBeenCalled();
});

test('a successful kick confirms the action even if DMs are closed', async () => {
    const interaction = command();
    const user = member();
    spyOn(Logging, 'findOne').mockResolvedValue(null);
    user.send.mockRejectedValue(new Error('closed'));
    await new Kick().kick(user, 'reason', interaction, {});
    expect(interaction.guild.members.kick).toHaveBeenCalledWith(user, 'reason');
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Success');
});

test('ban can keep history and suppresses mentions in moderator-supplied reasons', async () => {
    const interaction = command();
    const user = member();
    await new Ban().ban(user, '@everyone', 'Keep Messages', interaction, {});
    expect(interaction.guild.members.ban).toHaveBeenCalledWith(user, {
        deleteMessageSeconds: 0,
        reason: '@everyone',
    });
    expect(interaction.editReply.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('ban:unban:1:3');
});

test('purge skips pins, old messages and other authors, and reports the actual deletion count', async () => {
    const recent = { author: { id: '3' }, bulkDeletable: true, pinned: false };
    const messages = new Collection([
        ['a', recent],
        ['b', { ...recent, pinned: true }],
        ['c', { ...recent, bulkDeletable: false }],
        ['d', { ...recent, author: { id: '4' } }],
    ]);
    const channel = {
        bulkDelete: mock(async () => new Collection([['a', recent]])),
        messages: { fetch: mock(async () => messages) },
    };
    const interaction = { ...command(), channel };
    await new Purge().purge(1.5, undefined, interaction);
    expect(channel.messages.fetch).not.toHaveBeenCalled();
    await new Purge().purge(5, { id: '3' }, interaction);
    expect(channel.messages.fetch).toHaveBeenCalledWith({ before: '123', limit: 5 });
    expect([...channel.bulkDelete.mock.calls[0][0].keys()]).toEqual(['a']);
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Removed 1 of 4');
});

test('addrole refuses roles with permissions the moderator does not hold', async () => {
    const interaction = command();
    const target = { ...member(), roles: { cache: new Map(), add: mock() } };
    const role = {
        id: '4',
        editable: true,
        permissions: new PermissionsBitField(PermissionsBitField.Flags.Administrator),
    };
    const moderator = {
        ...interaction.member,
        permissions: new PermissionsBitField(PermissionsBitField.Flags.ManageRoles),
    };
    await new AddRole().addrole(target, role, { ...interaction, member: moderator });
    expect(target.roles.add).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.reply.mock.calls)).toContain('permissions you hold');
});

test('say checks moderation rights in the destination channel', async () => {
    const target = { send: mock(), type: ChannelType.GuildText };
    const member = {
        permissionsIn: () =>
            new PermissionsBitField([
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
            ]),
    };
    const interaction = { ...command(), member };
    await new Say().say('@everyone', target, interaction);
    expect(target.send).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.reply.mock.calls)).toContain('manage messages');
});

test('a failed sudo post still removes the webhook and cannot ping a role', async () => {
    const webhook = {
        delete: mock(async () => {}),
        send: mock().mockRejectedValue(new Error('denied')),
    };
    const channel = { type: ChannelType.GuildText, createWebhook: async () => webhook };
    const interaction = { ...command(), channel };
    await new Sudo().sudo(
        { displayAvatarURL: () => null, displayName: 'Member' },
        '<@&4>',
        interaction
    );
    expect(webhook.send).toHaveBeenCalledWith({ allowedMentions: { parse: [] }, content: '<@&4>' });
    expect(webhook.delete).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Could not post');
});

function nukeCommand(customId: string, administrator = true) {
    const channel = {
        clone: mock(async () => ({ send: async () => {} })),
        delete: mock(),
        id: '10',
        type: ChannelType.GuildText,
    };
    const choice = {
        appPermissions: new PermissionsBitField(PermissionsBitField.Flags.ManageChannels),
        channelId: channel.id,
        customId,
        memberPermissions: new PermissionsBitField(
            administrator ? PermissionsBitField.Flags.Administrator : 0n
        ),
        update: mock(),
        user: { id: '2' },
    };
    const awaitMessageComponent = mock(async ({ filter }) => {
        expect(filter({ ...choice, user: { id: 'other' } })).toBe(false);
        expect(filter(choice)).toBe(true);
        return choice;
    });
    const reply = mock(async () => ({ resource: { message: { awaitMessageComponent } } }));
    return { ...command(), channel, reply };
}

test('nuke cancels on refusal or lost admin privileges and keeps the original if cloning fails', async () => {
    for (const interaction of [nukeCommand('nuke:cancel'), nukeCommand('nuke:confirm', false)]) {
        await new Nuke().nuke(interaction);
        expect(interaction.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
        expect(interaction.channel.clone).not.toHaveBeenCalled();
        expect(interaction.channel.delete).not.toHaveBeenCalled();
    }
    const interaction = nukeCommand('nuke:confirm');
    interaction.channel.clone.mockRejectedValue(new Error('denied'));
    await new Nuke().nuke(interaction);
    expect(interaction.channel.delete).not.toHaveBeenCalled();
});

test('confirmed replacement keeps the clone permissions intact and deletes the original once', async () => {
    const interaction = nukeCommand('nuke:confirm');
    await new Nuke().nuke(interaction);
    expect(interaction.channel.clone).toHaveBeenCalledTimes(1);
    expect(interaction.channel.delete).toHaveBeenCalledTimes(1);
});
