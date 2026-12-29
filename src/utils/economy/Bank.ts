import type { ButtonInteraction, ModalSubmitInteraction } from 'discord.js';
import Balance from '../../mongo/Balance.js';
import { type HomeButtons, renderHome } from './Home.js';
import { parseCoinAmount } from './Transfers.js';

/** Move the wallet as it exists at write time, including concurrent message payouts. */
export async function handleDeposit(interaction: ButtonInteraction, buttons: HomeButtons) {
    await interaction.deferUpdate();
    const previous = await Balance.findOneAndUpdate(
        { Cash: { $gt: 0 }, IdJoined: `${interaction.user.id}-${interaction.guild!.id}` },
        [{ $set: { Bank: { $add: [{ $ifNull: ['$Bank', 0] }, '$Cash'] }, Cash: 0 } }],
        { projection: { Cash: 1 }, returnDocument: 'before', updatePipeline: true }
    );
    const message = previous?.Cash
        ? `✅ Deposited 💰 \`${previous.Cash.toLocaleString('en')}\` into your bank.`
        : '❌ You have no cash to deposit.';
    await renderHome(interaction, buttons, message);
}

/** Debit and credit the same profile in one operation without changing net worth. */
export async function withdrawBankFunds(id: string, amount: number): Promise<boolean> {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
        return false;
    }
    const result = await Balance.updateOne(
        { Bank: { $gte: amount }, IdJoined: id },
        [
            {
                $set: {
                    Bank: { $subtract: ['$Bank', amount] },
                    Cash: { $add: [{ $ifNull: ['$Cash', 0] }, amount] },
                },
            },
        ],
        { updatePipeline: true }
    );
    return result.matchedCount === 1;
}

/** The modal and slash command share the same conditional debit. */
export async function handleWithdraw(
    interaction: ModalSubmitInteraction,
    input: string,
    buttons: HomeButtons
) {
    if (!interaction.isFromMessage()) {
        return;
    }
    await interaction.deferUpdate();
    const amount = parseCoinAmount(input);
    const id = `${interaction.user.id}-${interaction.guild!.id}`;
    const message = amount
        ? (await withdrawBankFunds(id, amount))
            ? `✅ Withdrew 💰 \`${amount.toLocaleString('en')}\` from your bank.`
            : '❌ You have insufficient funds in your bank.'
        : '❌ Enter a positive whole number of coins.';
    await renderHome(interaction, buttons, message);
}
