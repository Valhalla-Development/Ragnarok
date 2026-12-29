import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    type GuildMember,
    MessageFlags,
    PermissionsBitField,
    type Role,
    type User,
} from 'discord.js';
import { Discord, Guard, Slash, SlashOption } from 'discordx';
import { config } from '../../config/Config.js';
import { BotHasPerm } from '../../guards/BotHasPerm.js';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import { isAIStaff } from '../../utils/ai/Client.js';
import { log } from '../../utils/Console.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Moderation')
export class AddRole {
    /**
     * Add a role to a specified user.
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param user - The user to add the role to
     * @param role - The role to add to the user
     */
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.ManageRoles],
        description: 'Add a role to a specified user.',
    })
    @Guard(
        UserHasPerm([PermissionsBitField.Flags.ManageRoles]),
        BotHasPerm([PermissionsBitField.Flags.ManageRoles])
    )
    async addrole(
        @SlashOption({
            description: 'User to add the role to',
            name: 'user',
            required: true,
            type: ApplicationCommandOptionType.User,
        })
        user: GuildMember | User,
        @SlashOption({
            description: 'Role to add to the user',
            name: 'role',
            required: true,
            type: ApplicationCommandOptionType.Role,
        })
        role: Role,
        interaction: CommandInteraction
    ): Promise<void> {
        if (!(interaction.inCachedGuild() && 'roles' in user)) {
            await RagnarokComponent(interaction, 'Error', 'Select a current server member.', true);
            return;
        }
        const targetMember = user;

        if (targetMember.id === interaction.user.id) {
            await RagnarokComponent(interaction, 'Error', 'You cannot give yourself a role!', true);
            return;
        }

        try {
            if (role.id === interaction.guild.id || !role.editable) {
                await RagnarokComponent(
                    interaction,
                    'Error',
                    'Choose an unmanaged role below my highest role.',
                    true
                );
                return;
            }

            if (
                interaction.user.id !== interaction.guild.ownerId &&
                (interaction.member.roles.highest.comparePositionTo(role) <= 0 ||
                    !interaction.member.permissions.has(role.permissions))
            ) {
                await RagnarokComponent(
                    interaction,
                    'Error',
                    'Choose a role below your highest role that grants only permissions you hold.',
                    true
                );
                return;
            }

            // AI staff privileges are independent of Discord's permission hierarchy.
            if (
                config.AI_STAFF_ROLE_IDS.includes(role.id) &&
                !isAIStaff([...interaction.member.roles.cache.keys()], interaction.user.id)
            ) {
                await RagnarokComponent(
                    interaction,
                    'Error',
                    'Only AI staff can assign an AI staff role.',
                    true
                );
                return;
            }

            // Check if the user already has the role
            if (targetMember.roles.cache.has(role.id)) {
                await RagnarokComponent(
                    interaction,
                    'Error',
                    `${targetMember} already has the role: ${role}`,
                    true
                );
                return;
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await targetMember.roles.add(role, `Requested by ${interaction.user.id}`);

            await RagnarokComponent(
                interaction,
                'Success',
                `I have added the ${role} role to ${targetMember}`,
                true
            );
        } catch (error) {
            log.error('Failed to add role', error);

            await RagnarokComponent(
                interaction,
                'Error',
                'Could not add this role. Check role hierarchy and my Manage Roles permission.',
                true
            );
        }
    }
}
