import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ChannelType, Collection, ContainerComponent, PermissionsBitField } from 'discord.js';
import { MessageCreate } from '../src/events/MessageCreate.js';
import { MessageReactionRemove } from '../src/events/MessageReactionRemove.js';
import { MessageUpdate } from '../src/events/MessageUpdate.js';
import AdsProtection from '../src/mongo/AdsProtection.js';
import Dad from '../src/mongo/Dad.js';
import Honeypot from '../src/mongo/Honeypot.js';
import Logging from '../src/mongo/Logging.js';
import Rock from '../src/mongo/Rock.js';
import StarBoard from '../src/mongo/StarBoard.js';
import { buildHoneypotWarningContainer } from '../src/utils/Honeypot.js';
import { log } from '../src/utils/Console.js';
import { canShareAcrossChannels } from '../src/utils/MessagePolicy.js';

afterEach(() => mock.restore());

function setup() {
    const honeypot = spyOn(Honeypot, 'findOne').mockResolvedValue(null);
    const ads = spyOn(AdsProtection, 'exists').mockResolvedValue(null);
    const dad = spyOn(Dad, 'exists').mockResolvedValue(null);
    const rock = spyOn(Rock, 'findOne').mockResolvedValue(null);
    spyOn(log, 'warn').mockImplementation(() => undefined);
    const guild = {
        id: '123',
        roles: { everyone: {} },
        members: { me: {} },
        channels: { cache: new Map() },
    };
    const read = new PermissionsBitField(['ViewChannel', 'ReadMessageHistory']);
    const fetch = mock(async () => ({
        author: { id: 'poster', displayAvatarURL: () => 'https://example.invalid/avatar.png' },
        content: 'Example',
        attachments: new Collection(),
    }));
    const source = {
        id: '456',
        type: ChannelType.GuildText,
        guild,
        permissionsFor: () => read,
        isTextBased: () => true,
        permissionOverwrites: { cache: new Collection() },
        messages: { fetch },
    };
    guild.channels.cache.set(source.id, source);
    const channel = {
        id: '999',
        type: ChannelType.GuildAnnouncement,
        isDMBased: () => false,
        permissionsFor: () => read,
        send: mock(async () => ({ delete: async () => undefined })),
        messages: { fetch: mock(async () => null) },
    };
    const client = { user: { id: 'bot' } };
    const message = {
        guild,
        guildId: guild.id,
        client,
        channel,
        channelId: channel.id,
        author: { id: 'member' },
        member: { id: 'member', bannable: true, ban: mock(async () => undefined) },
        content: 'https://discord.com/channels/123/456/789',
        delete: mock(async () => undefined),
        deletable: true,
    };
    return {
        message,
        source,
        fetch,
        honeypot,
        ads,
        dad,
        rock,
        run: () => new MessageCreate().onMessage([message], client),
    };
}

test('ordinary conversation skips unrelated configuration queries', async () => {
    const { message, run, ads, dad, rock } = setup();
    message.content = 'good morning';
    await run();
    for (const query of [ads, dad, rock]) {
        expect(query).not.toHaveBeenCalled();
    }
});

test('quotes fetch a public message once and suppress pings', async () => {
    const { message, run, fetch } = setup();
    await run();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(message.channel.send.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
});

test('private, age-restricted and permission-restricted sources cannot be reposted', async () => {
    const { message, source, run, fetch } = setup();
    expect(canShareAcrossChannels({ ...source, nsfw: true })).toBe(false);
    expect(canShareAcrossChannels({ ...source, type: ChannelType.PrivateThread })).toBe(false);
    source.permissionOverwrites.cache.set('role', {
        deny: new PermissionsBitField(['ReadMessageHistory']),
    });
    await run();
    expect(fetch).not.toHaveBeenCalled();
    expect(message.channel.send).not.toHaveBeenCalled();
    source.permissionOverwrites.cache.clear();
    source.permissionsFor = () => new PermissionsBitField();
    message.channelId = source.id;
    await run();
    expect(fetch).not.toHaveBeenCalled();
});

test('new and edited blocked links never disable protection or trigger previews', async () => {
    const { message, ads, run, fetch } = setup();
    const disable = spyOn(AdsProtection, 'deleteOne').mockResolvedValue({});
    spyOn(Logging, 'findOne').mockResolvedValue(null);
    ads.mockResolvedValue({ _id: 'enabled' });
    await run();
    message.deletable = false;
    await run();
    message.deletable = true;
    await new MessageUpdate().onMessageUpdate([{ content: 'earlier' }, message]);
    expect(disable).not.toHaveBeenCalled();
    expect(message.delete).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
});

test('a missing honeypot warning never results in a ban', async () => {
    const { message, honeypot, run } = setup();
    honeypot.mockResolvedValue({ ChannelId: message.channelId, WarningMessageId: 'missing' });
    await run();
    expect(message.member.ban).not.toHaveBeenCalled();
});

test('removing a star cannot delete a user message from the board', async () => {
    const { message, source } = setup();
    message.channelId = source.id;
    source.isThread = () => false;
    source.permissionsFor = () => new PermissionsBitField(['SendMessages']);
    spyOn(StarBoard, 'findOne').mockResolvedValue({ ChannelId: source.id });
    await new MessageReactionRemove().onReactionRemove([
        { emoji: { name: '⭐' }, message },
        { id: 'voter' },
    ]);
    expect(message.delete).not.toHaveBeenCalled();
});

test('the live warning must match the stored action before a honeypot ban', async () => {
    const { message, honeypot, run } = setup();
    honeypot.mockResolvedValue({
        ChannelId: message.channelId,
        WarningMessageId: 'warning',
        Mode: 'ban',
    });
    const update = spyOn(Honeypot, 'findOneAndUpdate').mockResolvedValue(null);
    const warning = { id: 'warning', author: { id: 'bot' } };
    message.channel.messages.fetch
        .mockResolvedValueOnce({ ...warning, components: [] })
        .mockResolvedValueOnce({
            ...warning,
            components: [
                new ContainerComponent(buildHoneypotWarningContainer(0, 'softban').toJSON()),
            ],
        })
        .mockResolvedValueOnce({
            ...warning,
            components: [new ContainerComponent(buildHoneypotWarningContainer(0, 'ban').toJSON())],
        });
    await run();
    await run();
    expect(message.member.ban).not.toHaveBeenCalled();
    await run();
    expect(message.member.ban).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
});
