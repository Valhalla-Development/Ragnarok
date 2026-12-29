import { ChannelType, Events, MessageFlags, PermissionsBitField } from 'discord.js';
import type { ArgsOf } from 'discordx';
import { Discord, On } from 'discordx';
import Logging from '../mongo/Logging.js';
import { blockAdvertisement } from '../utils/MessagePolicy.js';
import { RagnarokContainer } from '../utils/Util.js';

@Discord()
export class MessageUpdate {
    @On({ event: Events.MessageUpdate })
    async onMessageUpdate([oldMessage, newMessage]: ArgsOf<'messageUpdate'>) {
        if (!newMessage.guild || newMessage.author?.bot) {
            return;
        }

        if (oldMessage.content === newMessage.content) {
            return;
        }

        // Apply the same link policy to edits before logging them.
        await blockAdvertisement(newMessage);

        // Logging for message edits.
        const logging = await Logging.findOne({ GuildId: newMessage.guild.id });
        if (!logging?.ChannelId) {
            return;
        }

        if (!(oldMessage.content && newMessage.author)) {
            return;
        }

        if (oldMessage.content.length + (newMessage.content?.length ?? 0) > 6000) {
            return;
        }

        const chn =
            newMessage.guild.channels.cache.get(logging.ChannelId) ??
            (await newMessage.guild.channels.fetch(logging.ChannelId));

        if (
            !chn ||
            chn.type !== ChannelType.GuildText ||
            !chn.permissionsFor(chn.guild.members.me!).has(PermissionsBitField.Flags.SendMessages)
        ) {
            return;
        }

        const container = RagnarokContainer(
            'Message Updated',
            [
                `**Author:** ${newMessage.author.tag}`,
                `**Avatar:** ${newMessage.author.displayAvatarURL({ extension: 'png' })}`,
                `**Message Link:** ${newMessage.url}`,
                '',
                `**Before:**\n${oldMessage.content.slice(0, 1024)}`,
                '',
                `**After:**\n${(newMessage.content ?? '*No content*').slice(0, 1024)}`,
            ].join('\n')
        );

        await chn.send({
            allowedMentions: { parse: [] },
            components: [container],
            flags: MessageFlags.IsComponentsV2,
        });
    }
}
