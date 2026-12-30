import { ChannelType, Events, MessageFlags, PermissionsBitField } from 'discord.js';
import type { ArgsOf } from 'discordx';
import { Discord, On } from 'discordx';
import Logging from '../mongo/Logging.js';
import { forgetGameBoard } from '../utils/games/Sessions.js';
import { clearDeletedHoneypotWarning } from '../utils/Honeypot.js';
import { RagnarokContainer } from '../utils/Util.js';

@Discord()
export class MessageDelete {
    /**
     * Handler for MessageDelete event.
     * @param message
     */
    @On({ event: Events.MessageDelete })
    async onMessageDelete([message]: ArgsOf<'messageDelete'>) {
        forgetGameBoard(message.id);
        if (!message.guild) {
            return;
        }
        if (!message.author || message.author.id === message.client.user.id) {
            await clearDeletedHoneypotWarning(message.guild.id, message.channelId, [message.id]);
            return;
        }
        if (message.author.bot) {
            return;
        }

        // If logging is enabled, send an embed to the set channel
        const logging = await Logging.findOne({ GuildId: message.guild.id });
        if (logging?.ChannelId) {
            const channelId = logging.ChannelId;
            // Fetch the logging channel
            const chn =
                message.guild?.channels.cache.get(channelId) ??
                (await message.guild?.channels.fetch(channelId));

            // Check if the channel exists, is a text channel, and has the necessary permissions to send messages
            if (
                chn &&
                chn.type === ChannelType.GuildText &&
                chn
                    .permissionsFor(chn.guild.members.me!)
                    .has(PermissionsBitField.Flags.SendMessages)
            ) {
                const attachments = message.attachments.size
                    ? message.attachments.map((attachment) => attachment.proxyURL)
                    : null;

                if (!(message.content?.length || attachments)) {
                    return;
                }
                const body = [
                    `**Message sent by ${message.author}, deleted in ${message.channel}**`,
                    message.content?.length ? message.content.slice(0, 3900) : '',
                    attachments?.length ? `\n**Attachments:**\n${attachments.join('\n')}` : '',
                    `\n**ID:** \`${message.id}\``,
                ]
                    .filter(Boolean)
                    .join('\n');
                const container = RagnarokContainer('Message Deleted', body.slice(0, 3900));
                await chn.send({
                    allowedMentions: { parse: [] },
                    components: [container],
                    flags: MessageFlags.IsComponentsV2,
                });
            }
        }
    }
}
