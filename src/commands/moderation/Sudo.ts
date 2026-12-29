import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ChannelType,
    type CommandInteraction,
    type GuildMember,
    MessageFlags,
    PermissionsBitField,
    type User,
    type Webhook,
} from 'discord.js';
import { Discord, Guard, Slash, SlashOption } from 'discordx';
import { BotHasPerm } from '../../guards/BotHasPerm.js';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import { log } from '../../utils/Console.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Moderation')
export class Sudo {
    /**
     * Send a message as another user
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param user - The user to send the message as
     * @param input - The message to send as the user
     */
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.ManageMessages],
        description: 'Send a message using a member’s avatar and name via a temporary webhook.',
    })
    @Guard(
        UserHasPerm([
            PermissionsBitField.Flags.ManageMessages,
            PermissionsBitField.Flags.SendMessages,
        ]),
        BotHasPerm([PermissionsBitField.Flags.ManageWebhooks])
    )
    async sudo(
        @SlashOption({
            description: 'The user to send the message as',
            name: 'user',
            required: true,
            type: ApplicationCommandOptionType.User,
        })
        user: GuildMember | User,
        @SlashOption({
            description: 'The message to send as the user',
            maxLength: 1000,
            minLength: 2,
            name: 'input',
            required: true,
            type: ApplicationCommandOptionType.String,
        })
        input: string,
        interaction: CommandInteraction
    ): Promise<void> {
        if (interaction.channel?.type !== ChannelType.GuildText) {
            await RagnarokComponent(
                interaction,
                'Error',
                'The channel type must be a text channel.',
                true
            );
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        let webhook: Webhook | undefined;
        try {
            webhook = await interaction.channel.createWebhook({
                avatar: user.displayAvatarURL({ extension: 'png' }),
                name: user.displayName,
                reason: `Ragnarok sudo requested by ${interaction.user.id}`,
            });
            await webhook.send({ allowedMentions: { parse: [] }, content: input });
        } catch {
            await RagnarokComponent(
                interaction,
                'Error',
                'Could not post that message. Check the display name and my webhook permissions.',
                true
            );
            return;
        } finally {
            // Never include a webhook URL or token in errors or logs.
            if (webhook) {
                await webhook
                    .delete()
                    .catch(() =>
                        log.warn(
                            `Failed to remove a temporary webhook in channel ${interaction.channelId}`
                        )
                    );
            }
        }

        await RagnarokComponent(interaction, 'Success', 'Message posted.', true);
    }
}
