import {
    type CommandInteraction,
    type MessageComponentInteraction,
    MessageFlags,
    PermissionsBitField,
} from 'discord.js';
import type { GuardFunction } from 'discordx';

// A channel's Manage Permissions override does not authorize guild-wide role grants.
export function canManageGuildRoles(
    interaction: CommandInteraction | MessageComponentInteraction
): boolean {
    return (
        interaction.inCachedGuild() &&
        interaction.member.permissions.has(PermissionsBitField.Flags.ManageRoles) &&
        interaction.memberPermissions.has(PermissionsBitField.Flags.ManageRoles)
    );
}

/**
 * Check current permissions, including channel overrides, on commands and their controls.
 * @param requiredPermissions An array of bigint values representing the required permissions.
 * @returns A GuardFunction to be used as middleware in Discord interactions.
 */
export function UserHasPerm(
    requiredPermissions: bigint[]
): GuardFunction<CommandInteraction | MessageComponentInteraction> {
    return async (interaction, _client, next) => {
        const missingPermissions = requiredPermissions.filter((permission) =>
            permission === PermissionsBitField.Flags.ManageRoles
                ? !canManageGuildRoles(interaction)
                : !interaction.memberPermissions?.has(permission)
        );

        if (missingPermissions.length > 0) {
            const permissionNames = new PermissionsBitField(missingPermissions).toArray();
            await interaction.reply({
                content: `You need the following permissions for this action: \`${permissionNames.join(', ')}\`.`,
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        await next();
    };
}
