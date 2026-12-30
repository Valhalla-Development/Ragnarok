import {
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    type ModalSubmitInteraction,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
// @ts-expect-error no type file available for this package
import converter from 'number-to-words-en';
import type { BalanceInterface } from '../../mongo/Balance.js';
import { RagnarokComponent } from '../Util.js';
import { playerRank } from './Leaderboard.js';
import { getOrCreateBalance } from './Profile.js';
import { clearEconomyViewTimer, scheduleEconomyViewTimer } from './SessionTimers.js';

export interface HomeButtons {
    baltopButton: ButtonBuilder;
    claimButton: ButtonBuilder;
    depositButton: ButtonBuilder;
    farmButton: ButtonBuilder;
    fishButton: ButtonBuilder;
    gambleButton?: ButtonBuilder;
    harvestButton?: ButtonBuilder;
    heistButton: ButtonBuilder;
    itemsButton: ButtonBuilder;
    plantButton?: ButtonBuilder;
    shopButton?: ButtonBuilder;
    withdrawButton: ButtonBuilder;
}

/**
 * Builds the home container with all sections
 * @param interaction - The interaction to get user data from
 * @param balance - The user's balance data
 * @param rankPos - The user's rank position
 * @param currentTotalSeeds - Total number of seeds
 * @param currentTotalFish - Total number of fish
 * @param currentTotalFarm - Total number of farm items
 * @param wealthStatusMessage - Temporary message to display under wealth text
 * @param claimStatusMessage - Temporary message to display in treasure vault section
 * @param buttons - Button instances from the main Economy class
 * @returns ContainerBuilder with all sections
 */
export function buildHomeContainer(
    interaction: CommandInteraction | ButtonInteraction | ModalSubmitInteraction,
    balance: BalanceInterface,
    rankPos: string,
    currentTotalSeeds: number,
    currentTotalFish: number,
    currentTotalFarm: number,
    buttons: HomeButtons,
    wealthStatusMessage?: string,
    claimStatusMessage?: string
): ContainerBuilder {
    const now = Date.now();
    const cash = Number(balance.Cash ?? 0);
    const bank = Number(balance.Bank ?? 0);
    const total = Number(balance.Total ?? 0);
    const stealCool = Number(balance.StealCool ?? 0);
    const fishCool = Number(balance.FishCool ?? 0);
    const farmCool = Number(balance.FarmCool ?? 0);
    const hourly = Number(balance.Hourly ?? 0);
    const daily = Number(balance.Daily ?? 0);
    const weekly = Number(balance.Weekly ?? 0);
    const monthly = Number(balance.Monthly ?? 0);
    // ═══════════════════════════════════════════════════════════════
    // User Profile & Rank
    // ═══════════════════════════════════════════════════════════════
    const headerText = new TextDisplayBuilder().setContent(
        [
            `# 🏰 **${interaction.user.displayName}'s Empire**`,
            `> 👑 ***Rank ${rankPos} on Leaderboard***`,
        ].join('\n')
    );

    // ═══════════════════════════════════════════════════════════════
    // Balance Display
    // ═══════════════════════════════════════════════════════════════
    const wealthText = new TextDisplayBuilder().setContent(
        [
            '## 💎 **Wealth Portfolio**',
            `> 💵 **Wallet Cash:** 💰 \`${cash.toLocaleString('en')}\``,
            `> 🏦 **Bank Vault:** 💰 \`${bank.toLocaleString('en')}\``,
            `> 🌟 **Net Worth:** 💰 \`${total.toLocaleString('en')}\``,
            wealthStatusMessage ? `> ${wealthStatusMessage}` : '',
        ].join('\n')
    );

    // ═══════════════════════════════════════════════════════════════
    // Cooldown Display
    // ═══════════════════════════════════════════════════════════════
    let readyCrops = 0;
    let nextHarvest = Number.POSITIVE_INFINITY;
    for (const plot of balance.FarmPlot ?? []) {
        if (
            plot.CropStatus === 'harvest' ||
            (typeof plot.CropGrowTime === 'number' && plot.CropGrowTime <= now)
        ) {
            readyCrops++;
        } else if (typeof plot.CropGrowTime === 'number') {
            nextHarvest = Math.min(nextHarvest, plot.CropGrowTime);
        }
    }
    const farmingStatus =
        now < farmCool
            ? `⏳ <t:${Math.ceil(farmCool / 1000)}:R>`
            : readyCrops
              ? `✅ **${readyCrops}** ready to harvest`
              : Number.isFinite(nextHarvest)
                ? `Next harvest <t:${Math.ceil(nextHarvest / 1000)}:R>`
                : balance.Items?.FarmingTools
                  ? currentTotalSeeds > 0
                      ? 'Ready to plant'
                      : 'Buy seeds in the shop'
                  : 'Ready to farm';
    const activityText = new TextDisplayBuilder().setContent(
        [
            '## ⚡ **Activity Status**',
            `> 🔥 **Heist:** ${now > stealCool ? '✅ `Ready to Strike!`' : `⏳ <t:${Math.round(stealCool / 1000)}:R>`}`,
            `> 🎣 **Fishing:** ${balance.Items?.FishingRod ? `${now > fishCool ? '✅ `Cast Your Line!`' : `⏳ <t:${Math.round(fishCool / 1000)}:R>`}` : '❌ `Need Fishing Rod`'}`,
            `> 🌾 **Farming:** ${farmingStatus}`,
        ].join('\n')
    );

    // ═══════════════════════════════════════════════════════════════
    // Inventory Management
    // ═══════════════════════════════════════════════════════════════
    const storageText = new TextDisplayBuilder().setContent(
        [
            '## 🎒 **Storage Empire**',
            `> 🌱 **Seed Vault:** ${
                balance.Boosts?.SeedBag
                    ? `\`${Number(currentTotalSeeds).toLocaleString('en')}\` / \`${Number(balance.Boosts.SeedBag).toLocaleString('en')}\``
                    : '🚫 `Vault Locked`'
            }`,
            `> 🐟 **Fish Cooler:** ${
                balance.Boosts?.FishBag
                    ? `\`${Number(currentTotalFish).toLocaleString('en')}\` / \`${Number(balance.Boosts.FishBag).toLocaleString('en')}\``
                    : '🚫 `Cooler Locked`'
            }`,
            `> 🥕 **Harvest Bin:** ${
                balance.Boosts?.FarmBag
                    ? `\`${Number(currentTotalFarm).toLocaleString('en')}\` / \`${Number(balance.Boosts.FarmBag).toLocaleString('en')}\``
                    : '🚫 `Bin Locked`'
            }`,
            `> 🏡 **Farm Plots:** ${
                balance.Boosts?.FarmPlot
                    ? `\`${balance.FarmPlot.length.toLocaleString('en')}\` / \`${Number(balance.Boosts.FarmPlot).toLocaleString('en')}\``
                    : '🚫 `No Land Owned`'
            }`,
        ].join('\n')
    );

    // ═══════════════════════════════════════════════════════════════
    // Claim Rewards
    // ═══════════════════════════════════════════════════════════════
    const unlock = balance.ClaimNewUser ?? 0;
    const availability = (time: number) => {
        const readyAt = Math.max(time, unlock);
        return readyAt <= now ? '🎉 `Open Now!`' : `⏳ <t:${Math.ceil(readyAt / 1000)}:R>`;
    };
    const treasureText = new TextDisplayBuilder().setContent(
        [
            '## 🎁 **Treasure Vault**',
            `> ⏰ **Hourly Chest:** ${availability(hourly)}`,
            `> 🌅 **Daily Vault:** ${availability(daily)}`,
            `> 📅 **Weekly Safe:** ${availability(weekly)}`,
            `> 🗓️ **Monthly Prize:** ${availability(monthly)}`,
            claimStatusMessage ? `> ${claimStatusMessage}` : '',
        ].join('\n')
    );

    // Compute availability from this profile without changing the session's buttons.
    const control = (button: ButtonBuilder, enabled: boolean) =>
        ButtonBuilder.from(button.toJSON())
            .setStyle(enabled ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .setDisabled(!enabled);
    const depositButton = control(buttons.depositButton, cash > 0);
    const withdrawButton = control(buttons.withdrawButton, bank >= 1);
    const fishButton = control(
        buttons.fishButton,
        Boolean(balance.Items?.FishingRod) && now >= fishCool
    );
    const farmButton = control(buttons.farmButton, now >= farmCool);
    const heistButton = control(buttons.heistButton, now >= stealCool);
    const plantButton = buttons.plantButton && control(buttons.plantButton, now >= farmCool);
    const harvestButton =
        buttons.harvestButton && balance.Items?.FarmingTools && balance.FarmPlot?.length
            ? control(buttons.harvestButton, true).setLabel(
                  readyCrops ? 'Harvest Crops' : 'Check Crops'
              )
            : undefined;
    const claimButton = control(
        buttons.claimButton,
        now >= unlock && Math.min(hourly, daily, weekly, monthly) <= now
    );
    const refresh = new ButtonBuilder()
        .setCustomId(`economy_home_${interaction.user.id}`)
        .setLabel('Refresh')
        .setStyle(ButtonStyle.Secondary);

    return new ContainerBuilder()
        .addTextDisplayComponents(headerText)
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Large))
        .addTextDisplayComponents(wealthText)
        .addActionRowComponents((row) =>
            row.addComponents(
                buttons.baltopButton,
                ...(buttons.gambleButton ? [buttons.gambleButton] : []),
                depositButton,
                withdrawButton
            )
        )
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(activityText)
        .addActionRowComponents((row) =>
            row.addComponents(
                heistButton,
                fishButton,
                ...(balance.Items?.FarmingTools ? [] : [farmButton]),
                ...(plantButton && balance.Items?.FarmingTools ? [plantButton] : []),
                ...(harvestButton ? [harvestButton] : []),
                ...(buttons.shopButton ? [buttons.shopButton] : [])
            )
        )
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(storageText)
        .addActionRowComponents((row) => row.addComponents(buttons.itemsButton))
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(treasureText)
        .addActionRowComponents((row) => row.addComponents(claimButton, refresh));
}

/**
 * Asynchronously updates the home container based on user interaction.
 * @param interaction - The interaction (Command, Button, or Modal) triggering the update.
 * @param client - The Discord client.
 * @param buttons - Button instances from the main Economy class
 * @param wealthStatusMessage - Temporary message to display under wealth text
 * @param claimStatusMessage - Temporary message to display in treasure vault section
 * @returns The built home container
 */
export async function updateHomeContainer(
    interaction: CommandInteraction | ButtonInteraction | ModalSubmitInteraction,
    buttons: HomeButtons,
    wealthStatusMessage?: string,
    claimStatusMessage?: string
): Promise<ContainerBuilder | null> {
    // Fetch user balance based on their ID and guild ID
    const balance = await getOrCreateBalance(interaction);

    // If balance is not found, show an error message and return
    if (!balance) {
        await RagnarokComponent(
            interaction,
            'Error',
            'No economy profile found. Send a message in this server to create one, then rerun `/economy`.',
            true
        );
        return null;
    }

    const rank = await playerRank(interaction.guild!.id, interaction.user.id, balance.Total ?? 0);
    const rankPos = converter.toOrdinal(rank);
    const items = balance.Items;
    const currentTotalSeeds =
        (items?.CornSeeds ?? 0) +
        (items?.WheatSeeds ?? 0) +
        (items?.PotatoSeeds ?? 0) +
        (items?.TomatoSeeds ?? 0);
    const currentTotalFish =
        (items?.Trout ?? 0) +
        (items?.KingSalmon ?? 0) +
        (items?.SwordFish ?? 0) +
        (items?.PufferFish ?? 0);
    const currentTotalFarm = balance.HarvestedCrops?.length ?? 0;

    // Build the container
    return buildHomeContainer(
        interaction,
        balance,
        rankPos,
        currentTotalSeeds,
        currentTotalFish,
        currentTotalFarm,
        buttons,
        wealthStatusMessage,
        claimStatusMessage
    );
}

/**
 * Asynchronously handles the home interaction (Command or Button).
 * @param interaction - The interaction (Command or Button) triggering the home function.
 * @param buttons - Button instances from the main Economy class
 */
export async function handleHome(
    interaction: CommandInteraction | ButtonInteraction,
    buttons: HomeButtons
) {
    if (interaction.isButton()) {
        clearEconomyViewTimer(interaction.message.id);
        await interaction.deferUpdate();
    } else {
        await interaction.deferReply();
    }

    return await renderHome(interaction, buttons);
}

/** Keep a receipt visible until the next action to avoid another database read. */
export async function renderHome(
    interaction: CommandInteraction | ButtonInteraction | ModalSubmitInteraction,
    buttons: HomeButtons,
    wealthStatusMessage?: string,
    claimStatusMessage?: string
) {
    const homeContainer = await updateHomeContainer(
        interaction,
        buttons,
        wealthStatusMessage,
        claimStatusMessage
    );
    if (!homeContainer) {
        return;
    }

    return await interaction.editReply({
        attachments: [],
        components: [homeContainer],
        flags: MessageFlags.IsComponentsV2,
    });
}

/** Only reload the profile if the player is still viewing the activity result. */
export function scheduleHome(interaction: ButtonInteraction, buttons: HomeButtons) {
    scheduleEconomyViewTimer(interaction.message.id, 10_000, async (isCurrent) => {
        const home = await updateHomeContainer(interaction, buttons);
        // Navigation can arrive while the profile and rank queries are running.
        if (home && isCurrent()) {
            await interaction.editReply({
                attachments: [],
                components: [home],
                flags: MessageFlags.IsComponentsV2,
            });
        }
    });
}
