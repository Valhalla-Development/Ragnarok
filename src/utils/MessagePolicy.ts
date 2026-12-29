import {
    ChannelType,
    type GuildTextBasedChannel,
    type Message,
    type PartialMessage,
    PermissionsBitField,
} from 'discord.js';
import urlRegexSafe from 'url-regex-safe';
import AdsProtection from '../mongo/AdsProtection.js';
import { log } from './Console.js';
import { deletableCheck } from './Util.js';

const { ManageMessages, ReadMessageHistory, ViewChannel } = PermissionsBitField.Flags;
const link = urlRegexSafe({ strict: false });

export function containsLink(content: string): boolean {
    // url-regex-safe returns a stateful global expression.
    link.lastIndex = 0;
    return link.test(content);
}

/** A role or member denial can restrict history even if @everyone has access. */
export function canShareAcrossChannels(source: GuildTextBasedChannel): boolean {
    return (
        (source.type === ChannelType.GuildText || source.type === ChannelType.GuildAnnouncement) &&
        !source.nsfw &&
        source.permissionsFor(source.guild.roles.everyone).has([ViewChannel, ReadMessageHistory]) &&
        !source.permissionOverwrites.cache.some(({ deny }) =>
            deny.any([ViewChannel, ReadMessageHistory])
        )
    );
}

/** Return true for a blocked post even when channel permissions prevent removal. */
export async function blockAdvertisement(message: Message | PartialMessage): Promise<boolean> {
    if (!(message.guild && message.content && containsLink(message.content))) {
        return false;
    }
    const { channel, member } = message;
    if (channel.isDMBased() || (member && channel.permissionsFor(member).has(ManageMessages))) {
        return false;
    }
    const enabled = await AdsProtection.exists({ GuildId: message.guild.id, Status: true });
    if (!enabled) {
        return false;
    }
    if (!message.deletable) {
        log.warn(
            `Cannot remove a blocked link in channel ${message.channelId}. Check Manage Messages.`
        );
        return true;
    }

    try {
        await message.delete();
        const notice = await channel.send({
            allowedMentions: { parse: [] },
            content: `**Link detected:** Your message was removed, ${message.author ?? 'unknown author'}.`,
        });
        deletableCheck(notice, 5000);
    } catch (error) {
        if ((error as { code?: number }).code !== 10_008) {
            log.warn('Could not remove a blocked link or send its notice', error);
        }
    }
    return true;
}
