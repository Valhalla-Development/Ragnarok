import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    ContainerBuilder,
    type GuildMember,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
    type User,
} from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import moment from 'moment';
import Birthdays from '../../mongo/Birthdays.js';
import {
    birthdayCountdown,
    birthdaysDisabled,
    birthdaysEnabled,
    lookupBirthday,
    nextBirthday,
} from '../../utils/Birthday.js';
import { paginationComponentsV2, RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Fun')
export class Birthday {
    /**
     * View the birthday of the author of the interaction or a specified user.
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param user - Optional user to fetch
     */
    @Slash({
        description: 'View the birthday of yourself or another user.',
        name: 'birthday',
    })
    async birthday(
        @SlashOption({
            description: 'View birthday of a user',
            name: 'user',
            required: false,
            type: ApplicationCommandOptionType.User,
        })
        user: GuildMember | User | null,
        interaction: CommandInteraction
    ): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const memberId = user ? ('user' in user ? user.id : undefined) : interaction.user.id;
        const result = await lookupBirthday(interaction.guild!.id, memberId);
        await RagnarokComponent(interaction, result.title, result.message, true);
    }

    /** Store only a month and day. Existing per-server announcement markers must survive edits. */
    @Slash({ description: 'Set the month and day of your birthday', name: 'birthday-set' })
    async set(
        @SlashOption({
            description: 'Enter MM/DD, for example 12/31. Leave out your birth year.',
            name: 'date',
            required: true,
            type: ApplicationCommandOptionType.String,
        })
        date: string,
        interaction: CommandInteraction
    ): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!(await birthdaysEnabled(interaction.guild!.id))) {
            await RagnarokComponent(interaction, 'Error', birthdaysDisabled, true);
            return;
        }

        const value = date.trim();
        const birthday = value.length === 5 ? nextBirthday(value) : null;
        if (!birthday) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Enter a real month and day as `MM/DD`, for example `12/31`. Leave out the year.',
                true
            );
            return;
        }

        await Birthdays.updateOne(
            { UserId: interaction.user.id },
            { $set: { Date: value } },
            { upsert: true }
        );
        await RagnarokComponent(
            interaction,
            'Success',
            `Your birthday is set to **${birthday.format('MMMM Do')}**. Servers with birthdays enabled can display and announce it. Use \`/birthday-delete\` to remove it everywhere.`,
            true
        );
    }

    /** Allow users to remove their data even if their server disabled announcements. */
    @Slash({ description: 'Remove your birthday from all servers', name: 'birthday-delete' })
    async deleteBirthday(interaction: CommandInteraction): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const removed = await Birthdays.deleteOne({ UserId: interaction.user.id });
        await RagnarokComponent(
            interaction,
            'Birthday',
            removed.deletedCount
                ? 'Your birthday has been removed from all servers.'
                : 'You have no birthday set.',
            true
        );
    }

    @Slash({ description: 'Show upcoming birthdays in this server', name: 'birthdays' })
    async list(interaction: CommandInteraction): Promise<void> {
        await interaction.deferReply();
        const guild = interaction.guild!;
        if (!(await birthdaysEnabled(guild.id))) {
            await RagnarokComponent(interaction, 'Error', birthdaysDisabled);
            return;
        }

        // Fill small rosters with one bounded request. Large servers may have a partial
        // member cache, so label that result instead of downloading the entire server.
        const members =
            guild.members.cache.size < guild.memberCount && guild.memberCount <= 1000
                ? await guild.members.list({ limit: 1000 }).catch(() => guild.members.cache)
                : guild.members.cache;
        const memberIds = new Set(members.keys());
        memberIds.add(interaction.user.id);
        const partial = memberIds.size < guild.memberCount;
        const notice = 'Showing known members only. Check anyone else with `/birthday`.';

        const ids = [...memberIds];
        const rows: { Date?: string | null; UserId?: string | null }[] = [];
        for (let start = 0; start < ids.length; start += 5000) {
            const batch = await Birthdays.find(
                { UserId: { $in: ids.slice(start, start + 5000) } },
                { _id: 0, Date: 1, UserId: 1 }
            ).lean();
            rows.push(...batch);
        }
        const now = moment();
        const upcoming = rows
            .flatMap((row) => {
                if (!(row.UserId && memberIds.has(row.UserId))) {
                    return [];
                }
                const next = nextBirthday(row.Date, now);
                return next ? [{ next, userId: row.UserId }] : [];
            })
            .sort(
                (a, b) => a.next.valueOf() - b.next.valueOf() || a.userId.localeCompare(b.userId)
            );

        if (!upcoming.length) {
            await RagnarokComponent(
                interaction,
                'Birthday',
                partial
                    ? `No matching birthdays found. ${notice}`
                    : 'No birthdays yet. Add yours with `/birthday-set`.'
            );
            return;
        }
        const itemsPerPage = 10;
        const totalPages = Math.ceil(upcoming.length / itemsPerPage);
        const buildPage = (page: number): Promise<ContainerBuilder> => {
            const start = page * itemsPerPage;
            const lines = upcoming
                .slice(start, start + itemsPerPage)
                .map(
                    ({ next, userId }) =>
                        `- <@${userId}> • **${next.format('MMMM Do')}** • ${birthdayCountdown(next, now)}`
                );
            const header = [
                '# 🎂 Upcoming birthdays',
                partial ? `> ${notice}` : '',
                totalPages > 1 ? `> Page ${page + 1} of ${totalPages}` : '',
            ]
                .filter(Boolean)
                .join('\n');
            return Promise.resolve(
                new ContainerBuilder()
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(header))
                    .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))
            );
        };

        await paginationComponentsV2(interaction, buildPage, totalPages);
    }
}
