import { Category } from '@discordx/utilities';
import { ApplicationCommandOptionType, type CommandInteraction, MessageFlags } from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import { withdrawBankFunds } from '../../utils/economy/Bank.js';
import { getOrCreateBalance } from '../../utils/economy/Profile.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Economy')
export class Withdraw {
    /**
     * Withdraw money from the bank
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param amount - Amount to withdraw
     */
    @Slash({ description: 'Withdraw money from the bank' })
    async withdraw(
        @SlashOption({
            description: 'Amount to withdraw',
            minValue: 10,
            name: 'amount',
            required: true,
            type: ApplicationCommandOptionType.Integer,
        })
        amount: number,
        interaction: CommandInteraction
    ): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!Number.isSafeInteger(amount) || amount < 10) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Withdraw at least 10 whole coins.',
                true
            );
            return;
        }
        const balance = await getOrCreateBalance(interaction);
        if (!(await withdrawBankFunds(balance.IdJoined!, amount))) {
            await RagnarokComponent(
                interaction,
                'Error',
                'There is not enough in your bank. Check your balance in `/economy` and try again.',
                true
            );
            return;
        }

        await RagnarokComponent(
            interaction,
            'Success',
            `You have withdrawn 💰 \`${amount.toLocaleString('en')}\``,
            true
        );
    }
}
