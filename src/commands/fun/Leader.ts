import { Category } from '@discordx/utilities';
import { ApplicationCommandOptionType, type CommandInteraction } from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import Level from '../../mongo/Level.js';
import LevelConfig from '../../mongo/LevelConfig.js';
import { paginationComponentsV2, RagnarokComponent, RagnarokContainer } from '../../utils/Util.js';

const pageSize = 10;
const medals = ['🥇', '🥈', '🥉'];

@Discord()
@Category('Fun')
export class Leader {
    /** Load a single page at a time. Resolve ties consistently with the level card. */
    @Slash({ description: 'Browse server XP rankings or jump to your place.' })
    async leader(
        @SlashOption({
            description: 'Open the page containing your rank',
            name: 'mine',
            type: ApplicationCommandOptionType.Boolean,
        })
        mine: boolean | undefined,
        interaction: CommandInteraction
    ): Promise<void> {
        await interaction.deferReply();
        const guildId = interaction.guild!.id;
        const filter = { GuildId: guildId };
        if (await LevelConfig.exists(filter)) {
            await RagnarokComponent(
                interaction,
                'Info',
                'The level system is disabled for this server.'
            );
            return;
        }

        const count = await Level.countDocuments(filter);
        if (!count) {
            await RagnarokComponent(
                interaction,
                'XP rankings',
                'Start chatting to earn your first XP.'
            );
            return;
        }

        const userId = interaction.user.id;
        const totalPages = Math.ceil(count / pageSize);
        let initialPage = 0;
        if (mine) {
            const score = await Level.findOne(
                { IdJoined: `${userId}-${guildId}` },
                { Xp: 1 }
            ).lean();
            if (score) {
                const xp = score.Xp ?? 0;
                const ahead = await Level.countDocuments({
                    GuildId: guildId,
                    $or: [{ Xp: { $gt: xp } }, { Xp: xp, UserId: { $lt: userId } }],
                });
                initialPage = Math.floor(ahead / pageSize);
            }
        }

        await paginationComponentsV2(
            interaction,
            async (page) => {
                const start = page * pageSize;
                const rows = await Level.find(filter, { _id: 0, Level: 1, UserId: 1, Xp: 1 })
                    .sort({ Xp: -1, UserId: 1 })
                    .skip(start)
                    .limit(pageSize)
                    .lean();
                const lines = rows.map((row, index) => {
                    const rank = start + index;
                    const name = row.UserId ? `<@${row.UserId}>` : 'Unknown player';
                    const marker = row.UserId === userId ? ' **(you)**' : '';
                    return `${medals[rank] ?? '🔹'} **#${rank + 1}** ${name}${marker} · Level ${row.Level ?? 0} · ${(row.Xp ?? 0).toLocaleString('en')} XP`;
                });
                return RagnarokContainer(
                    '🏆 XP rankings',
                    [
                        `Page ${page + 1} of ${totalPages} · ${count.toLocaleString('en')} ranked`,
                        '',
                        lines.join('\n') || 'This page is now empty.',
                    ].join('\n')
                );
            },
            totalPages,
            { initialPage }
        );
    }
}
