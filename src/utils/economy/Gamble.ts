import {
    ActionRowBuilder,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    MessageFlags,
    ModalBuilder,
    type ModalSubmitInteraction,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import Balance from '../../mongo/Balance.js';
import { RagnarokComponent, RagnarokContainer } from '../Util.js';

const expiredRound = 'This round has ended. Choose Coin Flip to place another wager.';

/** Each panel handles one outstanding modal or wager at a time. */
export class CoinFlip {
    private round?: { id: string; amount?: number };

    cancel() {
        this.round = undefined;
    }

    async play(
        interaction: ModalSubmitInteraction | ButtonInteraction,
        coinflipButton: ButtonBuilder,
        homeButton: ButtonBuilder
    ) {
        const userId = interaction.user.id;
        const back = ButtonBuilder.from(homeButton.toJSON())
            .setDisabled(false)
            .setStyle(ButtonStyle.Primary);

        if (interaction.isModalSubmit()) {
            await this.placeBet(interaction, back);
            return;
        }

        // The launch button ends in the player ID. Only a choice has a round ID.
        if (interaction.customId === `economy_coinflip_${userId}`) {
            this.round = { id: interaction.id };
            const field = new TextInputBuilder()
                .setCustomId('amountField')
                .setLabel('Whole coins to bet from your bank')
                .setPlaceholder('100')
                .setStyle(TextInputStyle.Short)
                .setMaxLength(21)
                .setRequired(true);
            await interaction.showModal(
                new ModalBuilder()
                    .setTitle('Coin Flip')
                    .setCustomId(`coinflipAmount_${interaction.id}_${userId}`)
                    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(field))
            );
            return;
        }

        const [, , side, id] = interaction.customId.split('_');
        if ((side !== 'heads' && side !== 'tails') || !this.round?.amount || this.round.id !== id) {
            await RagnarokComponent(interaction, 'Error', expiredRound, true);
            return;
        }

        // Consume before the first await so simultaneous clicks cannot settle twice.
        const { amount } = this.round;
        this.cancel();
        await interaction.deferUpdate();
        const answer = Math.random() < 0.5 ? 'heads' : 'tails';
        const won = answer === side;
        const delta = won ? amount : -amount;
        const balance = await Balance.findOneAndUpdate(
            { Bank: { $gte: amount }, IdJoined: `${userId}-${interaction.guild!.id}` },
            { $inc: { Bank: delta, Total: delta } },
            { projection: { Bank: 1 }, returnDocument: 'after' }
        );

        const result = balance
            ? RagnarokContainer(
                  won ? '✅ Coin Flip Victory' : '❌ Coin Flip Defeat',
                  [
                      `> The coin landed on **${answer}**. You chose **${side}**.`,
                      `> You ${won ? 'won' : 'lost'} 💰 \`${amount.toLocaleString('en')}\`.`,
                      `> Bank balance: 💰 \`${balance.Bank?.toLocaleString('en')}\``,
                  ].join('\n')
              )
            : RagnarokContainer(
                  'Coin Flip Cancelled',
                  'Your bank no longer covers this wager. No coins changed hands.'
              );
        result.addActionRowComponents((row) =>
            row.addComponents(
                ButtonBuilder.from(coinflipButton.toJSON())
                    .setDisabled(false)
                    .setLabel('Play Again'),
                back
            )
        );
        await interaction.editReply({ components: [result], flags: MessageFlags.IsComponentsV2 });
    }

    private async placeBet(interaction: ModalSubmitInteraction, back: ButtonBuilder) {
        const round = this.round;
        if (
            !round ||
            round.amount ||
            interaction.customId !== `coinflipAmount_${round.id}_${interaction.user.id}`
        ) {
            await RagnarokComponent(interaction, 'Error', expiredRound, true);
            return;
        }

        const input = interaction.fields.getTextInputValue('amountField').trim();
        const amount = Number(input.replaceAll(',', ''));
        if (
            !(
                /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(input) &&
                Number.isSafeInteger(amount) &&
                amount > 0
            )
        ) {
            this.cancel();
            await RagnarokComponent(
                interaction,
                'Error',
                'Enter a positive whole number of coins.',
                true
            );
            return;
        }

        round.amount = amount;
        const choice = (side: 'heads' | 'tails') =>
            new ButtonBuilder()
                .setLabel(side === 'heads' ? 'Heads' : 'Tails')
                .setStyle(ButtonStyle.Primary)
                .setCustomId(`economy_coinflip_${side}_${round.id}_${interaction.user.id}`);
        const prompt = RagnarokContainer(
            '🪙 Coin Flip',
            `> Wager: 💰 \`${amount.toLocaleString('en')}\`\n> Choose **Heads** or **Tails** to play, or go back to cancel.`
        ).addActionRowComponents((row) =>
            row.addComponents(choice('heads'), choice('tails'), back)
        );
        if (interaction.isFromMessage()) {
            await interaction.update({ components: [prompt], flags: MessageFlags.IsComponentsV2 });
        }
    }
}
