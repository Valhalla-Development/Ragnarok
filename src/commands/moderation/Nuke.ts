import { Category } from '@discordx/utilities';
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    type CommandInteraction,
    ComponentType,
    MessageFlags,
    PermissionsBitField,
    type TextChannel,
} from 'discord.js';
import { Discord, Guard, Slash } from 'discordx';
import { BotHasPerm } from '../../guards/BotHasPerm.js';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import { log } from '../../utils/Console.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Moderation')
export class Nuke {
    private readonly replacing = new Set<string>();

    /**
     * Replace a channel after a short, private confirmation by the administrator.
     * @param interaction - The command interaction.
     */
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.Administrator],
        description: 'Replace this channel and permanently delete its history after confirmation.',
    })
    @Guard(
        UserHasPerm([PermissionsBitField.Flags.Administrator]),
        BotHasPerm([PermissionsBitField.Flags.ManageChannels])
    )
    async nuke(interaction: CommandInteraction): Promise<void> {
        const { channel } = interaction;
        if (channel?.type !== ChannelType.GuildText) {
            await RagnarokComponent(interaction, 'Error', 'Choose a server text channel.', true);
            return;
        }

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId('nuke:cancel')
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('nuke:confirm')
                .setLabel('Delete and replace')
                .setStyle(ButtonStyle.Danger)
        );
        const response = await interaction.reply({
            components: [row],
            content: `Replace ${channel}? All messages and threads will be lost. Links and settings pointing to this channel will stop working. Confirm within 30 seconds.`,
            flags: MessageFlags.Ephemeral,
            withResponse: true,
        });
        const choice = await response.resource?.message
            ?.awaitMessageComponent({
                componentType: ComponentType.Button,
                filter: (button) =>
                    button.user.id === interaction.user.id && button.channelId === channel.id,
                time: 30_000,
            })
            .catch(() => null);

        if (!choice) {
            await interaction.editReply({
                components: [],
                content: 'Confirmation expired. Nothing changed.',
            });
            return;
        }
        if (choice.customId !== 'nuke:confirm') {
            await choice.update({ components: [], content: 'Cancelled. Nothing changed.' });
            return;
        }
        if (
            !(
                choice.memberPermissions?.has(PermissionsBitField.Flags.Administrator) &&
                choice.appPermissions.has(PermissionsBitField.Flags.ManageChannels)
            ) ||
            this.replacing.has(channel.id)
        ) {
            await choice.update({
                components: [],
                content:
                    'Cannot replace this channel. Check permissions and any pending replacements.',
            });
            return;
        }

        this.replacing.add(channel.id);
        try {
            await choice.update({ components: [], content: 'Creating the replacement channel…' });
            const reason = `Channel replacement requested by ${interaction.user.id}`;
            let replacement: TextChannel;
            try {
                // clone preserves parent, position and permission overwrites. Calling setParent
                // afterwards would sync category permissions and could expose a private channel.
                replacement = await channel.clone({ reason });
            } catch {
                await interaction.editReply({
                    content: 'Could not create a replacement. The original channel was kept.',
                });
                return;
            }

            try {
                await channel.delete(reason);
            } catch {
                await interaction.editReply({
                    content: `Could not remove the original channel. Check ${replacement} before retrying.`,
                });
                return;
            }

            await replacement
                .send({
                    content:
                        'Channel has been nuked!\nhttps://tenor.com/view/explosion-mushroom-cloud-atomic-bomb-bomb-boom-gif-4464831',
                })
                .catch((error: unknown) =>
                    log.error('Failed to announce channel replacement', error)
                );
        } finally {
            this.replacing.delete(channel.id);
        }
    }
}
