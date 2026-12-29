import {
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
    type User,
    UserSelectMenuBuilder,
    type UserSelectMenuInteraction,
} from 'discord.js';
import Balance from '../../mongo/Balance.js';
import { getOrCreateBalance } from './Profile.js';

type HeistResult =
    | { ok: false; message: string }
    | { ok: true; amount: number; autoDeposit: boolean; won: boolean };

/** Both commands use the same odds and settle both profiles and the cooldown together. */
export async function attemptHeist(
    interaction: CommandInteraction | UserSelectMenuInteraction,
    target: User
): Promise<HeistResult> {
    if (target.bot || target.id === interaction.user.id) {
        return { message: 'Choose another player in this server.', ok: false };
    }

    // Keep the roll stable if MongoDB retries the transaction after a write conflict.
    const won = Math.random() < 0.75;
    const percentage = won
        ? Math.floor(Math.random() * 51) + 35
        : Math.floor(Math.random() * 6) + 5;
    const guildId = interaction.guild!.id;
    return await Balance.db.transaction(async (session): Promise<HeistResult> => {
        const actor = await getOrCreateBalance(interaction, interaction.user.id, guildId, session);
        const now = Date.now();
        if (actor.StealCool && actor.StealCool > now) {
            return {
                message: `You can attempt another heist <t:${Math.ceil(actor.StealCool / 1000)}:R>.`,
                ok: false,
            };
        }

        const victim = await Balance.findOne({ IdJoined: `${target.id}-${guildId}` }, null, {
            session,
        });
        if (!victim || (victim.Cash ?? 0) < 10) {
            return { message: 'Your target needs at least 10 coins in their wallet.', ok: false };
        }

        const autoDeposit = won && Boolean(actor.Boosts?.AutoDeposit);
        const source = won ? victim : actor;
        const destination = won ? actor : victim;
        const from = won ? 'Cash' : 'Bank';
        const to = won && !autoDeposit ? 'Cash' : 'Bank';
        const available = Math.max(0, source[from] ?? 0);
        const amount = Math.floor((available * percentage) / 100);

        source[from] = (source[from] ?? 0) - amount;
        source.Total = (source.Total ?? 0) - amount;
        destination[to] = (destination[to] ?? 0) + amount;
        destination.Total = (destination.Total ?? 0) + amount;
        actor.StealCool = now + (won ? 120_000 : 240_000);

        await actor.save({ session });
        await victim.save({ session });
        return { amount, autoDeposit, ok: true, won };
    });
}

/**
 * Asynchronously handles the heist button interaction.
 * @param interaction - The ButtonInteraction triggering the heist function.
 * @param client - The Discord client.
 * @param homeButton - The home button to display
 */
export async function handleHeist(interaction: ButtonInteraction, homeButton: ButtonBuilder) {
    const heistContent = [
        `> 🎭 **${interaction.user.displayName}** is planning a heist...`,
        '> **75% chance to win**  •  Take 35% to 85% of their wallet. Wait 2 minutes to try again.',
        '> **25% chance to lose**  •  Pay 5% to 10% of your bank. Wait 4 minutes to try again.',
        '> Choose another player with at least 10 coins in their wallet.',
    ].join('\n');

    // Create user select menu for choosing heist targets
    const userSelectMenu = new UserSelectMenuBuilder()
        .setCustomId(`heist_target_select_${interaction.user.id}`)
        .setPlaceholder('Select target...')
        .setMinValues(1)
        .setMaxValues(1);

    // Construct the container with heist information
    const backButton = ButtonBuilder.from(homeButton.toJSON())
        .setDisabled(false)
        .setStyle(ButtonStyle.Primary);

    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('## 🏴‍☠️ **Heist Planning**'))
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(heistContent.trim()))
        .addActionRowComponents((row) => row.addComponents(userSelectMenu))
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addActionRowComponents((row) => row.addComponents(backButton));

    // Update the original message with the updated embed and components
    await interaction.update({
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    });
}
