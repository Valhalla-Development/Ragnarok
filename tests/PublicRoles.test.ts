import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ChannelType, Collection, ComponentType, PermissionsBitField } from 'discord.js';
import { AddRole } from '../src/commands/moderation/AddRole.js';
import { Config } from '../src/commands/moderation/Config.js';
import { RoleMenuCommand } from '../src/commands/moderation/RoleMenu.js';
import { config } from '../src/config/Config.js';
import { isPublicRole } from '../src/guards/PublicRole.js';
import { UserHasPerm } from '../src/guards/UserHasPerm.js';
import AutoRole from '../src/mongo/AutoRole.js';
import RoleMenu from '../src/mongo/RoleMenu.js';

afterEach(() => mock.restore());

function roleInteraction() {
    const guild = {
        id: '1',
        channels: { cache: new Collection() },
        members: { me: {} },
        ownerId: '10',
        roles: { cache: new Collection() },
    };
    const role = {
        guild,
        editable: true,
        id: '333',
        name: 'Books',
        permissions: new PermissionsBitField(),
    };
    guild.roles.cache.set(role.id, role);
    const roles = {
        add: mock(),
        cache: new Collection(),
        highest: { comparePositionTo: () => 1 },
        remove: mock(),
    };
    return {
        channelId: '222',
        customId: 'rm:333',
        deferred: false,
        async deferReply() {
            this.deferred = true;
        },
        editReply: mock(),
        guild,
        inCachedGuild: () => true,
        member: { id: '100', roles },
        message: { id: '444' },
        role,
        values: [role.id],
    };
}

test('both public role settings reject privileged selections without replacing previous choices', async () => {
    const interaction = roleInteraction();
    interaction.role.permissions.add(PermissionsBitField.Flags.Administrator);
    spyOn(AutoRole, 'findOne').mockResolvedValue(null);
    spyOn(RoleMenu, 'findOne').mockResolvedValue(null);
    const autoWrite = spyOn(AutoRole, 'findOneAndUpdate');
    const menuWrite = spyOn(RoleMenu, 'findOneAndUpdate');
    const config = new Config();
    await config.onAutoroleSelect(interaction);
    await config.onRolemenuSelect(interaction);
    expect(autoWrite).not.toHaveBeenCalled();
    expect(menuWrite).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.editReply.mock.calls)).toContain('Nothing changed');
});

test('channel permission overrides, role hierarchy and missing bot access are checked', () => {
    const { guild, role, member } = roleInteraction();
    expect(isPublicRole(role, member)).toBe(true);
    member.roles.highest.comparePositionTo = () => 0;
    expect(isPublicRole(role, member)).toBe(false);
    expect(isPublicRole({ ...role, editable: false })).toBe(false);
    expect(isPublicRole({ ...role, id: guild.id })).toBe(false);
    const allow = new PermissionsBitField(PermissionsBitField.Flags.ManageMessages);
    guild.channels.cache.set('222', {
        permissionOverwrites: { cache: new Map([[role.id, { allow }]]) },
    });
    expect(isPublicRole(role)).toBe(false);
});

test('native role search saves a selection beyond the first 25 guild roles', async () => {
    const interaction = roleInteraction();
    const { guild, role } = interaction;
    for (let index = 0; index < 30; index++) {
        const id = String(index + 500);
        guild.roles.cache.set(id, { ...role, id });
    }
    interaction.values = ['529'];
    const write = spyOn(RoleMenu, 'findOneAndUpdate').mockResolvedValue(null);
    spyOn(RoleMenu, 'findOne').mockResolvedValue({ RoleList: ['529'] });
    await new Config().onRolemenuSelect(interaction);
    expect(write.mock.calls[0][1].$set.RoleList).toEqual(['529']);
    const panel = interaction.editReply.mock.calls[0][0].components[0].toJSON();
    const controls = panel.components.flatMap((item) => item.components ?? []);
    const select = controls.find((control) => control.type === ComponentType.RoleSelect);
    expect(select.max_values).toBe(25);
    expect(select.default_values).toEqual([{ id: '529', type: 'role' }]);
});

test('only the current role menu can grant roles and promoted roles are rejected immediately', async () => {
    const interaction = roleInteraction();
    const command = new RoleMenuCommand();
    spyOn(RoleMenu, 'findOne').mockResolvedValue({
        RoleList: ['333'],
        RoleMenuId: { channel: '222', message: '444' },
    });
    await command.onRoleMenuToggle({ ...interaction, message: { id: '999' } });
    expect(interaction.member.roles.add).not.toHaveBeenCalled();
    await command.onRoleMenuToggle(interaction);
    expect(interaction.member.roles.add).toHaveBeenCalledWith('333');
    interaction.member.roles.cache.set('333', interaction.role);
    await command.onRoleMenuToggle(interaction);
    expect(interaction.member.roles.remove).toHaveBeenCalledWith('333');
    interaction.member.roles.cache.delete('333');
    interaction.role.permissions.add(PermissionsBitField.Flags.BanMembers);
    await command.onRoleMenuToggle(interaction);
    expect(interaction.member.roles.add).toHaveBeenCalledTimes(1);
});

test('posting a menu updates only its address and omits unavailable roles', async () => {
    const interaction = roleInteraction();
    spyOn(RoleMenu, 'findOne').mockResolvedValue({ RoleList: ['333', '777'] });
    const update = spyOn(RoleMenu, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    const channel = {
        id: '222',
        type: ChannelType.GuildText,
        send: mock(async () => ({ channelId: '222', id: '444' })),
    };
    await new RoleMenuCommand().rolemenu({ ...interaction, channel });
    expect(update.mock.calls[0][1]).toEqual({
        $set: { RoleMenuId: { channel: '222', message: '444' } },
    });
    expect(JSON.stringify(channel.send.mock.calls)).toContain('rm:333');
    expect(JSON.stringify(channel.send.mock.calls)).not.toContain('rm:777');
});

test('channel overrides alone do not authorize server-wide role management', async () => {
    const permissions = [PermissionsBitField.Flags.ManageRoles];
    const guard = UserHasPerm(permissions);
    const interaction = {
        inCachedGuild: () => true,
        member: { permissions: new PermissionsBitField() },
        memberPermissions: new PermissionsBitField(permissions),
        reply: mock(),
    };
    const next = mock();
    await guard(interaction, {}, next, {});
    expect(next).not.toHaveBeenCalled();
    interaction.member.permissions.add(permissions);
    await guard(interaction, {}, next, {});
    expect(next).toHaveBeenCalledTimes(1);
});

test('AI staff roles cannot be offered publicly or granted by non-staff moderators', async () => {
    const original = config.AI_STAFF_ROLE_IDS;
    const control = roleInteraction();
    const user = { id: control.guild.ownerId };
    const interaction = { ...control, user, reply: mock() };
    const target = { id: '999', roles: { cache: new Collection(), add: mock() } };
    try {
        config.AI_STAFF_ROLE_IDS = [control.role.id, '555'];
        expect(isPublicRole(control.role)).toBe(false);
        const command = new AddRole();
        await command.addrole(target, control.role, interaction);
        expect(target.roles.add).not.toHaveBeenCalled();
        expect(JSON.stringify(interaction.reply.mock.calls)).toContain('Only AI staff');
        interaction.member.roles.cache.set('555', {});
        await command.addrole(target, control.role, interaction);
        expect(target.roles.add).toHaveBeenCalledTimes(1);
    } finally {
        config.AI_STAFF_ROLE_IDS = original;
    }
});
