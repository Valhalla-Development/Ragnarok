import { Category } from '@discordx/utilities';
import {
    ActionRowBuilder,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    ChannelType,
    type CommandInteraction,
    Events,
    MessageFlags,
    PermissionsBitField,
    type Role,
} from 'discord.js';
import type { ArgsOf } from 'discordx';
import { ButtonComponent, Discord, Guard, On, Slash } from 'discordx';
import { isPublicRole } from '../../guards/PublicRole.js';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import RoleMenu from '../../mongo/RoleMenu.js';
import { RagnarokComponent } from '../../utils/Util.js';

const ROLEMENU_BUTTON_PREFIX = 'rm:';

@Discord()
@Category('Moderation')
export class RoleMenuCommand {
    @Slash({
        defaultMemberPermissions: [
            PermissionsBitField.Flags.ManageGuild,
            PermissionsBitField.Flags.ManageRoles,
        ],
        description: 'Post or refresh the self-role menu in this channel',
    })
    @Guard(
        UserHasPerm([PermissionsBitField.Flags.ManageGuild, PermissionsBitField.Flags.ManageRoles])
    )
    async rolemenu(interaction: CommandInteraction): Promise<void> {
        const { guild, channel } = interaction;
        if (!guild || channel?.type !== ChannelType.GuildText) {
            await RagnarokComponent(interaction, 'Error', 'Choose a server text channel.', true);
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const config = await RoleMenu.findOne({ GuildId: guild.id });
        const storedRoleIds = (config?.RoleList ?? []).filter(
            (id): id is string => typeof id === 'string'
        );
        const roles = [...new Set(storedRoleIds)]
            .map((id) => guild.roles.cache.get(id))
            .filter((role): role is Role => isPublicRole(role))
            .slice(0, 25);
        if (!roles.length) {
            await RagnarokComponent(
                interaction,
                'Error',
                'No available public roles. Check my Manage Roles permission and select non-staff roles in `/config`.',
                true
            );
            return;
        }

        const payload = {
            components: buildRows(roles),
            content: '## 🎭 Role Menu\nUse the buttons below to toggle your roles.',
        };
        const current = config?.RoleMenuId;
        const existing =
            current?.channel === channel.id && current.message
                ? await channel.messages.fetch(current.message).catch(() => null)
                : null;
        const posted = existing ? await existing.edit(payload) : await channel.send(payload);

        // A concurrent configuration edit must not be overwritten by a menu refresh.
        await RoleMenu.updateOne(
            { GuildId: guild.id },
            { $set: { RoleMenuId: { channel: posted.channelId, message: posted.id } } }
        );
        const skipped = storedRoleIds.length - roles.length;
        await RagnarokComponent(
            interaction,
            'Success',
            `Role menu ${existing ? 'refreshed' : 'posted'} in <#${posted.channelId}> with ${roles.length} role option${roles.length > 1 ? 's' : ''}.` +
                (skipped
                    ? ` Skipped ${skipped} unavailable or privileged roles. Check \`/config\`.`
                    : ''),
            true
        );
    }

    @ButtonComponent({ id: new RegExp(`^${ROLEMENU_BUTTON_PREFIX}`) })
    async onRoleMenuToggle(interaction: ButtonInteraction): Promise<void> {
        if (!interaction.inCachedGuild()) {
            await RagnarokComponent(interaction, 'Error', 'This role menu is unavailable.', true);
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { guild, member } = interaction;
        const roleId = interaction.customId.slice(ROLEMENU_BUTTON_PREFIX.length);
        const config = await RoleMenu.findOne({ GuildId: guild.id });
        if (
            config?.RoleMenuId?.message !== interaction.message.id ||
            config?.RoleMenuId?.channel !== interaction.channelId ||
            !config.RoleList?.includes(roleId)
        ) {
            await RagnarokComponent(
                interaction,
                'Error',
                'This role button is outdated. Ask a moderator to run `/rolemenu` again.',
                true
            );
            return;
        }

        const role = guild.roles.cache.get(roleId);
        if (!isPublicRole(role)) {
            await RagnarokComponent(
                interaction,
                'Error',
                'That role is no longer available for self-assignment. Ask a moderator to check `/config`.',
                true
            );
            return;
        }

        const removing = member.roles.cache.has(role.id);
        try {
            if (removing) {
                await member.roles.remove(role.id);
            } else {
                await member.roles.add(role.id);
            }
        } catch {
            await RagnarokComponent(
                interaction,
                'Error',
                'Could not change this role. Ask a moderator to check permissions.',
                true
            );
            return;
        }
        await RagnarokComponent(
            interaction,
            'Success',
            removing ? `Removed ${role} from you.` : `Added ${role} to you.`,
            true
        );
    }

    // Defensive cleanup if the role menu message is removed manually.
    @On({ event: Events.MessageDelete })
    async onRoleMenuDelete([message]: ArgsOf<'messageDelete'>): Promise<void> {
        if (!message.guild || (message.author && message.author.id !== message.client.user.id)) {
            return;
        }

        await RoleMenu.updateOne(
            {
                GuildId: message.guild.id,
                'RoleMenuId.channel': message.channelId,
                'RoleMenuId.message': message.id,
            },
            { $set: { RoleMenuId: { channel: null, message: null } } }
        );
    }
}

function buildRows(roles: Role[]): ActionRowBuilder<ButtonBuilder>[] {
    const buttons = roles.map((role) =>
        new ButtonBuilder()
            .setCustomId(`${ROLEMENU_BUTTON_PREFIX}${role.id}`)
            .setLabel(role.name.slice(0, 80))
            .setStyle(ButtonStyle.Secondary)
    );

    const rows: ActionRowBuilder<ButtonBuilder>[] = [];
    for (let index = 0; index < buttons.length; index += 5) {
        rows.push(
            new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons.slice(index, index + 5))
        );
    }
    return rows;
}
