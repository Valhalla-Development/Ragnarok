import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    MessageFlags,
    PermissionsBitField,
    type User,
} from 'discord.js';
import { Discord, Guard, Slash, SlashOption } from 'discordx';
import { BotHasPerm } from '../../guards/BotHasPerm.js';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Moderation')
export class Purge {
    /**
     * Deletes eligible messages in a bounded window of channel history.
     * @param interaction - The command interaction.
     * @param amount - The number of recent messages to inspect.
     * @param user - Restrict deletion to this author.
     */
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.ManageMessages],
        description: 'Delete recent messages, skipping pinned messages and those over 14 days old.',
    })
    @Guard(
        UserHasPerm([PermissionsBitField.Flags.ManageMessages]),
        BotHasPerm([
            PermissionsBitField.Flags.ManageMessages,
            PermissionsBitField.Flags.ReadMessageHistory,
        ])
    )
    async purge(
        @SlashOption({
            description: 'Number of recent messages to scan',
            maxValue: 100,
            minValue: 1,
            name: 'amount',
            required: true,
            type: ApplicationCommandOptionType.Integer,
        })
        amount: number,
        @SlashOption({
            description: 'Only remove messages from this user',
            name: 'user',
            type: ApplicationCommandOptionType.User,
        })
        user: User | undefined,
        interaction: CommandInteraction
    ): Promise<void> {
        const { channel } = interaction;
        if (!(channel && 'bulkDelete' in channel)) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Use this command in a server text channel.',
                true
            );
            return;
        }
        if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Choose a whole number from 1 to 100.',
                true
            );
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const messages = await channel.messages.fetch({
                before: interaction.id,
                limit: amount,
            });
            const candidates = messages.filter(
                (message) =>
                    !message.pinned &&
                    message.bulkDeletable &&
                    (!user || message.author.id === user.id)
            );
            const count = candidates.size ? (await channel.bulkDelete(candidates, true)).size : 0;
            await RagnarokComponent(
                interaction,
                count ? 'Success' : 'Info',
                `Removed ${count} of ${messages.size} recent messages. Pinned messages and messages older than 14 days are kept.`,
                true
            );
        } catch {
            await RagnarokComponent(
                interaction,
                'Error',
                'Purge failed. Check my Read Message History and Manage Messages permissions.',
                true
            );
        }
    }
}
