import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    type GuildMember,
    type User,
} from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import { getOrCreateBalance } from '../../utils/economy/Profile.js';
import { transferBankFunds } from '../../utils/economy/Transfers.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Economy')
export class Give {
    /**
     * Give money to specified user from your Bank
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param user - User to give money to
     * @param amount - Amount to give the user
     */
    @Slash({ description: 'Give money to specified user from your Bank' })
    async give(
        @SlashOption({
            description: 'User to give money to',
            name: 'user',
            required: true,
            type: ApplicationCommandOptionType.User,
        })
        user: GuildMember | User,
        @SlashOption({
            description: 'Amount to give the user',
            minValue: 10,
            name: 'amount',
            required: true,
            type: ApplicationCommandOptionType.Integer,
        })
        amount: number,
        interaction: CommandInteraction
    ): Promise<void> {
        if (!Number.isSafeInteger(amount) || amount < 10) {
            await RagnarokComponent(interaction, 'Error', 'Please enter a valid amount.', true);
            return;
        }

        if (user.id === interaction.user.id) {
            await RagnarokComponent(
                interaction,
                'Error',
                "You can't give yourself money. <:wut:745408596233289839>",
                true
            );
            return;
        }

        if (!('user' in user) || user.user.bot) {
            await RagnarokComponent(interaction, 'Error', 'Choose a player in this server.', true);
            return;
        }
        await interaction.deferReply();
        const [balance, otherB] = await Promise.all([
            getOrCreateBalance(interaction),
            getOrCreateBalance(interaction, user.id),
        ]);

        const senderBank = Number(balance.Bank ?? 0);
        if (amount > senderBank) {
            await RagnarokComponent(
                interaction,
                'Error',
                'There is not enough in your bank. Check `/economy` and choose a smaller amount.',
                true
            );
            return;
        }

        const transferred = await transferBankFunds(balance.IdJoined!, otherB.IdJoined!, amount);
        if (!transferred) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Your balance changed before the transfer completed. Please retry with a valid amount.',
                true
            );
            return;
        }

        await RagnarokComponent(
            interaction,
            'Success',
            `You paid ${user} 💰 \`${amount.toLocaleString('en')}\``
        );
    }
}
