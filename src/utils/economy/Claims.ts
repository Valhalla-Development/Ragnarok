import type { ButtonInteraction } from 'discord.js';
import Balance from '../../mongo/Balance.js';
import { ecoPrices } from './Config.js';
import { type HomeButtons, renderHome } from './Home.js';
import { getOrCreateBalance } from './Profile.js';

const periods = [
    ['Hourly', 3_600_000, ecoPrices.claims.hourly],
    ['Daily', 86_400_000, ecoPrices.claims.daily],
    ['Weekly', 604_800_000, ecoPrices.claims.weekly],
    ['Monthly', 2_629_800_000, ecoPrices.claims.monthly],
] as const;

type Period = (typeof periods)[number][0];

export async function handleClaim(interaction: ButtonInteraction, buttons: HomeButtons) {
    await interaction.deferUpdate();
    const balance = await getOrCreateBalance(interaction);
    const now = Date.now();
    if (balance.ClaimNewUser && now < balance.ClaimNewUser) {
        await renderHome(
            interaction,
            buttons,
            undefined,
            `Your first rewards unlock <t:${Math.ceil(balance.ClaimNewUser / 1000)}:R>.`
        );
        return;
    }

    // Match each claimed cooldown as read. A second panel cannot claim it again.
    const previous: Partial<Record<Period, number | null>> = {};
    const next: Partial<Record<Period, number>> = {};
    const rewards: string[] = [];
    let total = 0;
    for (const [period, duration, price] of periods) {
        if ((balance[period] ?? 0) > now) {
            continue;
        }
        previous[period] = balance[period] ?? null;
        next[period] = now + duration;
        const amount = Math.floor(Math.random() * (price.max - price.min + 1)) + price.min;
        rewards.push(`${period} +${amount.toLocaleString('en')}`);
        total += amount;
    }

    let message = 'No rewards are available yet. Check the timers above.';
    if (total > 0) {
        const result = await Balance.updateOne(
            { IdJoined: balance.IdJoined, ClaimNewUser: balance.ClaimNewUser ?? null, ...previous },
            { $inc: { Bank: total, Total: total }, $set: { ClaimNewUser: 0, ...next } }
        );
        message = result.matchedCount
            ? `✅ Added 💰 \`${total.toLocaleString('en')}\` to your bank.\n> ${rewards.join(' · ')}`
            : 'These rewards were already claimed. Check the refreshed timers above.';
    }
    await renderHome(interaction, buttons, undefined, message);
}
