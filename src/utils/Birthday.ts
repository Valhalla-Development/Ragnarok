import { ChannelType, type Client, DiscordAPIError, type Guild } from 'discord.js';
import moment from 'moment';
import BirthdayConfig from '../mongo/BirthdayConfig.js';
import Birthdays from '../mongo/Birthdays.js';
import { log } from './Console.js';

/** Parse legacy MM/DD/YYYY rows and month/day entries, including leap days. */
export function nextBirthday(
    value: string | null | undefined,
    now = moment()
): moment.Moment | null {
    if (!value) {
        return null;
    }
    const date = moment(value.length === 5 ? `${value}/2000` : value, 'MM/DD/YYYY', true);
    if (!date.isValid()) {
        return null;
    }

    // Build each occurrence from scratch so February 29 never rolls back to February 28.
    for (let year = now.year(); year <= now.year() + 8; year++) {
        const next = moment([year, date.month(), date.date()]);
        if (next.isValid() && !next.isBefore(now, 'day')) {
            return next;
        }
    }
    return null;
}

export function birthdayCountdown(next: moment.Moment, now: moment.Moment): string {
    const days = next.diff(now.clone().startOf('day'), 'days');
    return days === 0
        ? 'today 🎉'
        : days === 1
          ? 'tomorrow'
          : `in ${days.toLocaleString('en')} days`;
}

export const birthdaysDisabled =
    'Birthdays are disabled here. A server admin can enable them in `/config` under Birthdays.';

export async function birthdaysEnabled(guildId: string): Promise<boolean> {
    return Boolean(await BirthdayConfig.exists({ GuildId: guildId, ChannelId: { $ne: null } }));
}

/** Slash and context lookups use the same local calendar as the announcement job. */
export async function lookupBirthday(guildId: string, memberId?: string) {
    if (!memberId) {
        return { message: 'Choose a member of this server.', title: 'Error' };
    }
    if (!(await birthdaysEnabled(guildId))) {
        return { message: birthdaysDisabled, title: 'Error' };
    }
    const record = await Birthdays.findOne({ UserId: memberId }, { Date: 1 }).lean();
    const now = moment();
    const next = nextBirthday(record?.Date, now);
    if (!next) {
        return {
            message: `<@${memberId}> has no birthday set. Use \`/birthday-set\` to add your own.`,
            title: 'Birthday',
        };
    }
    return {
        message: `<@${memberId}>'s birthday is **${birthdayCountdown(next, now)}** (${next.format('MMMM Do')}).`,
        title: '🎂 Birthday',
    };
}

// The five-minute cron can see the same nonmembers all day. Keep successful misses
// briefly, always preferring the live member cache if a player joins in the meantime.
const missingMembers = new WeakMap<Guild, { until: number; ids: Set<string> }>();

/** A missing member in a partial cache is inconclusive. Resolve only today's unknown IDs. */
async function birthdayMembers(guild: Guild, ids: string[]) {
    const members = new Set(ids.filter((id) => guild.members.cache.has(id)));
    if (guild.members.cache.size >= guild.memberCount) {
        return members;
    }
    let missing = missingMembers.get(guild);
    if (!missing || missing.until <= Date.now()) {
        missing = { ids: new Set(), until: Date.now() + 3_600_000 };
        missingMembers.set(guild, missing);
    }
    const unknown = ids.filter((id) => !(members.has(id) || missing.ids.has(id)));
    for (let start = 0; start < unknown.length; start += 100) {
        const requested = unknown.slice(start, start + 100);
        const batch = await guild.members.fetch({ user: requested }).catch(() => null);
        if (batch) {
            for (const id of requested) {
                if (batch.has(id)) {
                    members.add(id);
                } else {
                    missing.ids.add(id);
                }
            }
        }
    }
    return members;
}

// Earlier versions stored guild-year strings, then arrays of timestamp maps.
// A birthday selected for today with this year's marker was already announced.
function announcementRuns(value: unknown, now: moment.Moment) {
    const runs: Record<string, number> = {};
    for (const entry of Array.isArray(value) ? value : [value]) {
        if (typeof entry === 'string') {
            const match = /^(\d+)-(\d{4})$/.exec(entry);
            if (match?.[1] && Number(match[2]) === now.year()) {
                runs[match[1]] = now.unix();
            }
        } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            for (const [id, timestamp] of Object.entries(entry)) {
                if (typeof timestamp === 'number' && timestamp > (runs[id] ?? 0)) {
                    runs[id] = timestamp;
                }
            }
        }
    }
    return runs;
}

/**
 * Announce today's birthdays for every configured guild this process has.
 * Uses an atomic LastRun claim so concurrent ticks cannot double-ping.
 */
export async function runBirthdayAnnouncements(client: Client): Promise<{
    claimed: number;
    sent: number;
}> {
    const now = moment();
    const today = now.format('MM/DD');
    const attemptDate = now.format('YYYY-MM-DD');
    const nowUnix = now.unix();
    const cutoff = nowUnix - 86_400;
    const guildIds = [...client.guilds.cache.keys()];
    if (!guildIds.length) {
        return { claimed: 0, sent: 0 };
    }

    // Both storage formats have an indexed MM/DD prefix.
    const birthdays = await Birthdays.find({ Date: new RegExp(`^${today}(?:/\\d{4})?$`) }).lean();
    if (!birthdays.length) {
        return { claimed: 0, sent: 0 };
    }

    const candidates = birthdays.map((birthday) => ({
        ...birthday,
        runs: announcementRuns(birthday.LastRun, now),
    }));
    const birthdayConfigs = await BirthdayConfig.find({
        GuildId: { $in: guildIds },
        ChannelId: { $ne: null },
    }).lean();

    let claimed = 0;
    let sent = 0;

    await Promise.all(
        birthdayConfigs.map(async (config) => {
            const guildId = config.GuildId;
            const channelId = config.ChannelId;
            if (!(guildId && channelId)) {
                return;
            }

            const guild = client.guilds.cache.get(guildId);
            if (!guild) {
                return;
            }

            // Skip known claims and exhausted retries before touching Discord. The atomic
            // claim below is still authoritative when two ticks read the same snapshot.
            const pending = candidates.filter((birthday) => {
                if (!birthday.UserId) {
                    return false;
                }
                const attempts = birthday.AnnouncementAttempts?.[guildId];
                return !(
                    (birthday.runs[guildId] ?? 0) > cutoff ||
                    (attempts?.Date === attemptDate && attempts.Count >= 3)
                );
            });
            if (!pending.length) {
                return;
            }

            const memberIds = await birthdayMembers(
                guild,
                pending.map((birthday) => birthday.UserId!)
            );
            if (!memberIds.size) {
                return;
            }
            const channel = await guild.channels.fetch(channelId).catch(() => null);
            if (!channel || channel.type !== ChannelType.GuildText) {
                return;
            }

            await Promise.all(
                pending.map(async (birthday) => {
                    const userId = birthday.UserId;
                    if (!(userId && memberIds.has(userId))) {
                        return;
                    }

                    // Once any worker converts this row, merge into the live object.
                    // Reusing the snapshot then could overwrite another guild's claim.
                    const previousRuns = {
                        $cond: [
                            { $eq: [{ $type: '$LastRun' }, 'object'] },
                            '$LastRun',
                            { $literal: birthday.runs },
                        ],
                    };
                    const claimedDoc = await Birthdays.findOneAndUpdate(
                        {
                            _id: birthday._id,
                            Date: birthday.Date,
                            $nor: [
                                { [`LastRun.${guildId}`]: { $gt: cutoff } },
                                {
                                    LastRun: {
                                        $elemMatch: { [guildId]: { $gt: cutoff } },
                                    },
                                },
                            ],
                            $or: [
                                { [`AnnouncementAttempts.${guildId}.Date`]: { $ne: attemptDate } },
                                { [`AnnouncementAttempts.${guildId}.Count`]: { $lt: 3 } },
                            ],
                        },
                        [
                            {
                                $set: {
                                    [`AnnouncementAttempts.${guildId}`]: {
                                        Count: {
                                            $cond: [
                                                {
                                                    $eq: [
                                                        `$AnnouncementAttempts.${guildId}.Date`,
                                                        attemptDate,
                                                    ],
                                                },
                                                {
                                                    $add: [
                                                        {
                                                            $ifNull: [
                                                                `$AnnouncementAttempts.${guildId}.Count`,
                                                                0,
                                                            ],
                                                        },
                                                        1,
                                                    ],
                                                },
                                                1,
                                            ],
                                        },
                                        Date: attemptDate,
                                    },
                                    LastRun: {
                                        $mergeObjects: [previousRuns, { [guildId]: nowUnix }],
                                    },
                                },
                            },
                        ],
                        { updatePipeline: true }
                    );
                    if (!claimedDoc) {
                        return;
                    }
                    claimed += 1;

                    try {
                        await channel.send({
                            allowedMentions: { users: [userId] },
                            content: `It's <@${userId}>'s birthday! Say Happy Birthday! 🍰`,
                        });
                        sent += 1;
                    } catch (error) {
                        log.error(`Failed to send birthday message for ${userId}`, error);
                        // Only release rejected requests; transport failures may have delivered the message.
                        if (
                            error instanceof DiscordAPIError &&
                            error.status >= 400 &&
                            error.status < 500
                        ) {
                            await Birthdays.updateOne(
                                { _id: birthday._id, [`LastRun.${guildId}`]: nowUnix },
                                { $unset: { [`LastRun.${guildId}`]: 1 } }
                            );
                        }
                    }
                })
            );
        })
    );

    return { claimed, sent };
}
