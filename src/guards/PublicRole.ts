import { type GuildMember, PermissionFlagsBits, PermissionsBitField, type Role } from 'discord.js';
import { config } from '../config/Config.js';

const staffPermissions = new PermissionsBitField([
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.ManageThreads,
    PermissionFlagsBits.ManageNicknames,
    PermissionFlagsBits.ManageEvents,
    PermissionFlagsBits.ManageGuildExpressions,
    PermissionFlagsBits.MentionEveryone,
    PermissionFlagsBits.ModerateMembers,
    PermissionFlagsBits.MoveMembers,
    PermissionFlagsBits.MuteMembers,
    PermissionFlagsBits.DeafenMembers,
    PermissionFlagsBits.ViewAuditLog,
]).bitfield;

/**
 * Check at selection and assignment time because a public role can be repurposed
 * after the menu is posted. Channel overrides can grant moderation rights too.
 */
export function isPublicRole(role: Role | undefined, moderator?: GuildMember): role is Role {
    if (
        !role ||
        role.id === role.guild.id ||
        config.AI_STAFF_ROLE_IDS.includes(role.id) ||
        !role.guild.members.me ||
        !role.editable ||
        role.permissions.any(staffPermissions)
    ) {
        return false;
    }
    if (
        moderator &&
        moderator.id !== role.guild.ownerId &&
        moderator.roles.highest.comparePositionTo(role) <= 0
    ) {
        return false;
    }
    return !role.guild.channels.cache.some(
        (channel) =>
            'permissionOverwrites' in channel &&
            Boolean(channel.permissionOverwrites.cache.get(role.id)?.allow.any(staffPermissions))
    );
}
