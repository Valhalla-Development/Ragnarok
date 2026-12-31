import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ChannelType, DiscordAPIError } from 'discord.js';
import moment from 'moment';
import BirthdayConfig from '../src/mongo/BirthdayConfig.js';
import Birthdays from '../src/mongo/Birthdays.js';
import { birthdayCountdown, nextBirthday, runBirthdayAnnouncements } from '../src/utils/Birthday.js';
import { log } from '../src/utils/Console.js';

afterEach(() => mock.restore());

function setup(error?: Error, claimed = true) {
    spyOn(log, 'info').mockImplementation(() => {});
    spyOn(log, 'error').mockImplementation(() => {});
    const birthday = { _id: 'birthday', UserId: 'user', Date: moment().format('MM/DD') };
    const find = spyOn(Birthdays, 'find').mockReturnValue({ lean: async () => [birthday] });
    const configs = spyOn(BirthdayConfig, 'find').mockReturnValue({ lean: async () => [{ GuildId: 'guild', ChannelId: 'channel' }] });
    const claim = spyOn(Birthdays, 'findOneAndUpdate').mockResolvedValue(claimed ? {} : null);
    const release = spyOn(Birthdays, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    const send = error ? mock(async () => { throw error; }) : mock(async () => {});
    const channel = { id: 'channel', type: ChannelType.GuildText, send };
    const guild = {
        memberCount: 2,
        channels: { fetch: mock(async () => channel) },
        members: { cache: new Map(), fetch: mock(async () => new Map([['user', {}]])) },
    };
    const client = { guilds: { cache: new Map([['guild', guild]]) } };
    return { client, claim, release, send, find, configs, guild, birthday };
}

test('successful sends retain their atomic claim', async () => {
    const { client, release, send, claim } = setup();
    expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 1, sent: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    expect(claim.mock.calls[0][0].$or).toEqual([
        { 'AnnouncementAttempts.guild.Date': { $ne: moment().format('YYYY-MM-DD') } },
        { 'AnnouncementAttempts.guild.Count': { $lt: 3 } },
    ]);
});

test('rejected sends release only the matching claim for a later retry', async () => {
    const error = new DiscordAPIError({ message: 'Missing Permissions', code: 50013 }, 50013, 403, 'POST', 'https://example.invalid', {});
    const { client, release } = setup(error);
    expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 1, sent: 0 });
    expect(release.mock.calls[0][0]).toEqual({ _id: 'birthday', 'LastRun.guild': expect.any(Number) });
    expect(release.mock.calls[0][1]).toEqual({ $unset: { 'LastRun.guild': 1 } });
});

test('ambiguous transport and server failures retain claims to avoid duplicate sends', async () => {
    for (const error of [new Error('timeout'), new DiscordAPIError({ message: 'server error', code: 0 }, 0, 500, 'POST', 'https://example.invalid', {})]) {
        const { client, release } = setup(error);
        expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 1, sent: 0 });
        expect(release).not.toHaveBeenCalled();
        mock.restore();
    }
});

test('already claimed or exhausted announcements are not sent', async () => {
    const { client, release, send } = setup(undefined, false);
    expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 0, sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
});

test('empty indexed date lookup skips server configuration and Discord work', async () => {
    const { client, find, configs, guild } = setup();
    find.mockReturnValue({ lean: async () => [] });
    expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 0, sent: 0 });
    const today = moment();
    const filter = find.mock.calls[0][0].Date;
    expect(filter.test(today.format('MM/DD'))).toBe(true);
    expect(filter.test(today.format('MM/DD/YYYY'))).toBe(true);
    expect(filter.test(today.add(1, 'day').format('MM/DD'))).toBe(false);
    expect(configs).not.toHaveBeenCalled();
    expect(guild.channels.fetch).not.toHaveBeenCalled();
});

test('current, legacy, and exhausted announcement markers skip all Discord lookups', async () => {
    const { client, find, guild, claim, birthday } = setup();
    const attempt = { Date: moment().format('YYYY-MM-DD'), Count: 3 };
    const sent = { guild: moment().unix() };
    find.mockReturnValue({ lean: async () => [
        { ...birthday, LastRun: sent },
        { ...birthday, LastRun: [sent] },
        { ...birthday, AnnouncementAttempts: { guild: attempt } },
    ] });
    await runBirthdayAnnouncements(client);
    expect(guild.members.fetch).not.toHaveBeenCalled();
    expect(guild.channels.fetch).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
});

test('legacy strings and mixed arrays become a map without losing another server’s newest claim', async () => {
    const { client, find, claim, birthday } = setup();
    const now = moment();
    const recent = now.unix() - 60;
    const old = `111-${now.year() - 1}`;
    find.mockReturnValue({ lean: async () => [
        { ...birthday, LastRun: [old, { 222: recent }, { 222: 1 }, null, 42, `333-${now.year()}`] },
        { ...birthday, LastRun: old },
    ] });
    expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 2, sent: 2 });
    const previous = claim.mock.calls.map(([, pipeline]) =>
        pipeline[0].$set.LastRun.$mergeObjects[0].$cond
    );
    expect(previous[0]).toEqual([
        { $eq: [{ $type: '$LastRun' }, 'object'] },
        '$LastRun',
        { $literal: { 222: recent, 333: expect.any(Number) } },
    ]);
    expect(previous[1][2]).toEqual({ $literal: {} });
});

test('current-year legacy markers skip the matching server before Discord lookups', async () => {
    const { client, find, configs, guild, claim, birthday } = setup();
    client.guilds.cache.set('111', guild);
    configs.mockReturnValue({ lean: async () => [{ GuildId: '111', ChannelId: 'channel' }] });
    const marker = `111-${moment().year()}`;
    find.mockReturnValue({ lean: async () => [
        { ...birthday, LastRun: marker },
        { ...birthday, LastRun: [null, marker] },
    ] });
    expect(await runBirthdayAnnouncements(client)).toEqual({ claimed: 0, sent: 0 });
    expect(guild.members.fetch).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
});

test('cron resolves uncached users in one batch, only claiming current server members', async () => {
    const { client, find, configs, guild, claim, birthday } = setup();
    find.mockReturnValue({ lean: async () => [birthday, { ...birthday, UserId: 'unrelated' }] });
    await runBirthdayAnnouncements(client);
    expect(configs.mock.calls[0][0].GuildId).toEqual({ $in: ['guild'] });
    expect(guild.members.fetch).toHaveBeenCalledWith({ user: ['user', 'unrelated'] });
    expect(guild.members.fetch).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(claim.mock.calls[0][0].Date).toBe(birthday.Date);
});

test('calendar counts today all day and handles year rollover, leap days and invalid dates', () => {
    const now = moment('2027-12-31T23:59:59');
    expect(birthdayCountdown(nextBirthday('12/31/1992', now), now)).toContain('today');
    expect(birthdayCountdown(nextBirthday('01/01', now), now)).toBe('tomorrow');
    expect(nextBirthday('02/29', now)?.format('YYYY-MM-DD')).toBe('2028-02-29');
    expect(nextBirthday('02/29/2023', now)).toBeNull();
    expect(nextBirthday('04/31', now)).toBeNull();
});

test('cron caches only confirmed nonmembers and notices a later join immediately', async () => {
    const { client, guild, send } = setup();
    guild.members.fetch.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(new Map());
    await runBirthdayAnnouncements(client);
    await runBirthdayAnnouncements(client);
    await runBirthdayAnnouncements(client);
    expect(guild.members.fetch).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    guild.members.cache.set('user', {});
    await runBirthdayAnnouncements(client);
    expect(send).toHaveBeenCalledTimes(1);
});
