import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    type GuildMember,
    MessageFlags,
    PermissionsBitField,
    type User,
} from 'discord.js';
import { type Client, Discord, Guard, Slash, SlashOption } from 'discordx';
import { BotHasPerm } from '../../guards/BotHasPerm.js';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import Logging from '../../mongo/Logging.js';
import { log } from '../../utils/Console.js';
import { RagnarokComponent, RagnarokContainer } from '../../utils/Util.js';

@Discord()
@Category('Moderation')
export class Kick {
    /**
     * Kick a user from the server.
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param user - User to kick
     * @param reason - Reason for the kick (optional)
     */
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.KickMembers],
        description: 'Kick a user from the server.',
    })
    @Guard(
        UserHasPerm([PermissionsBitField.Flags.KickMembers]),
        BotHasPerm([PermissionsBitField.Flags.KickMembers])
    )
    async kick(
        @SlashOption({
            description: 'Specify the user to kick.',
            name: 'user',
            required: true,
            type: ApplicationCommandOptionType.User,
        })
        user: GuildMember | User,
        @SlashOption({
            description: 'Provide a reason for the kick.',
            maxLength: 512,
            name: 'reason',
            type: ApplicationCommandOptionType.String,
        })
        reason: string | undefined,
        interaction: CommandInteraction,
        client: Client
    ): Promise<void> {
        if (!(interaction.inCachedGuild() && 'roles' in user)) {
            await RagnarokComponent(interaction, 'Error', 'Select a current server member.', true);
            return;
        }

        // Prevent self-moderation.
        if (user.id === interaction.user.id) {
            await RagnarokComponent(interaction, 'Error', 'You cannot kick yourself!', true);
            return;
        }

        // Check if the user has a role that is higher than the message author
        if (
            interaction.user.id !== interaction.guild.ownerId &&
            interaction.member.roles.highest.comparePositionTo(user.roles.highest) <= 0
        ) {
            await RagnarokComponent(
                interaction,
                'Error',
                'You cannot kick someone at or above your highest role.',
                true
            );
            return;
        }

        // Check if user is kickable
        if (
            user.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
            user.permissions.has(PermissionsBitField.Flags.Administrator) ||
            !user.kickable
        ) {
            await RagnarokComponent(interaction, 'Error', `You cannot kick ${user}`, true);
            return;
        }

        // Check if user is the bot
        if (user.id === client.user?.id) {
            await RagnarokComponent(
                interaction,
                'Error',
                'You cannot kick me. :slight_frown:',
                true
            );
            return;
        }

        // Only confirm, notify and log a kick after Discord accepts it.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            await interaction.guild.members.kick(user, reason || 'No reason given.');
        } catch {
            await RagnarokComponent(
                interaction,
                'Error',
                'Kick failed. Check role hierarchy and my Kick Members permission.',
                true
            );
            return;
        }

        await RagnarokComponent(interaction, 'Success', `Kicked ${user} from this server.`, true);
        try {
            const dmContainer = RagnarokContainer(
                `You have been kicked from: \`${interaction.guild.name}\``,
                `**Reason:** ${reason || 'No reason given.'}\n**Moderator:** ${interaction.user.tag}`
            );
            await user.send({
                allowedMentions: { parse: [] },
                components: [dmContainer],
                flags: MessageFlags.IsComponentsV2,
            });
        } catch {
            // Do nothing
        }

        const logLines = [
            `${user} - \`@${user.user.tag}${user.user.discriminator === '0' ? '' : `#${user.user.discriminator}`}\``,
            `**Avatar:** ${user.user.displayAvatarURL()}`,
            `**Moderator:** ${interaction.user}`,
            `**ID:** \`${user.id}\``,
        ];
        if (reason) {
            logLines.push(`**Reason:** \`${reason}\``);
        }
        const logContainer = RagnarokContainer('Member Kicked', logLines.join('\n'));

        try {
            const logging = await Logging.findOne({ GuildId: interaction.guild.id });
            if (!logging?.ChannelId) {
                return;
            }

            const channel = interaction.guild.channels.cache.get(logging.ChannelId);
            if (channel?.isSendable()) {
                await channel.send({
                    allowedMentions: { parse: [] },
                    components: [logContainer],
                    flags: MessageFlags.IsComponentsV2,
                });
            }
        } catch (error) {
            log.error('Failed to log member kick', error);
        }
    }
}
