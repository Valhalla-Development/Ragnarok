import {
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import Balance from '../../mongo/Balance.js';
import { paginationComponentsV2 } from '../Util.js';

const USERS_PER_PAGE = 10;
const medals = ['🥇', '🥈', '🥉'];

/** Use the same tie-breaker here and on every page, including fresh accounts with equal totals. */
export async function playerRank(guildId: string, userId: string, total: number): Promise<number> {
    const ahead = await Balance.countDocuments({
        GuildId: guildId,
        $or: [{ Total: { $gt: total } }, { Total: total, UserId: { $lt: userId } }],
    });
    return ahead + 1;
}

/** Read only the visible page. Discord renders the member mentions in ranking order. */
export async function handleBaltop(
    interaction: ButtonInteraction,
    homeButton: ButtonBuilder,
    findMe = false
) {
    await interaction.deferUpdate();
    const guildId = interaction.guild!.id;
    const userId = interaction.user.id;
    const filter = { GuildId: guildId };
    const count = await Balance.countDocuments(filter);
    if (!count) {
        await interaction.followUp({
            content: 'There are no ranked players yet.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const totalPages = Math.ceil(count / USERS_PER_PAGE);
    let initialPage = 0;
    if (findMe) {
        const player = await Balance.findOne(
            { IdJoined: `${userId}-${guildId}` },
            { Total: 1 }
        ).lean();
        if (player) {
            const rank = await playerRank(guildId, userId, player.Total ?? 0);
            initialPage = Math.floor((rank - 1) / USERS_PER_PAGE);
        }
    }

    const buildPage = async (page: number) => {
        const start = page * USERS_PER_PAGE;
        const players = await Balance.find(filter, { _id: 0, Total: 1, UserId: 1 })
            .sort({ Total: -1, UserId: 1 })
            .skip(start)
            .limit(USERS_PER_PAGE)
            .lean();

        const lines = players.map((player, index) => {
            const place = start + index;
            const name = player.UserId ? `<@${player.UserId}>` : 'Unknown player';
            const marker = player.UserId === userId ? ' **(you)**' : '';
            return `${medals[place] ?? '🔹'} **#${place + 1}** ${name}${marker}\n\u3000\u3000💰 \`${(player.Total ?? 0).toLocaleString('en')}\``;
        });

        const backButton = ButtonBuilder.from(homeButton.toJSON())
            .setDisabled(false)
            .setStyle(ButtonStyle.Primary);
        const locate = new ButtonBuilder()
            .setCustomId(`economy_baltop_mine_${userId}`)
            .setLabel('Find Me')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(players.some((player) => player.UserId === userId));
        const header = new TextDisplayBuilder().setContent(
            [
                '# 💎 Hall of Fame',
                '',
                totalPages > 1 ? `> Page: ${page + 1}/${totalPages}` : '',
            ].join('\n')
        );

        return new ContainerBuilder()
            .addTextDisplayComponents(header)
            .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    lines.join('\n\n') || 'This page is now empty.'
                ),
                new TextDisplayBuilder().setContent(`-# ${count.toLocaleString('en')} ranked`)
            )
            .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
            .addActionRowComponents((row) =>
                row.addComponents(backButton, ...(totalPages > 1 ? [locate] : []))
            );
    };

    await paginationComponentsV2(interaction, buildPage, totalPages, { initialPage });
}
