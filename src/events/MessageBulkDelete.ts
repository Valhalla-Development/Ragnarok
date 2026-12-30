import { ChannelType, Events, MessageFlags, PermissionsBitField } from 'discord.js';
import type { ArgsOf, Client } from 'discordx';
import { Discord, On } from 'discordx';
import Logging from '../mongo/Logging.js';
import { forgetGameBoard } from '../utils/games/Sessions.js';
import { clearDeletedHoneypotWarning } from '../utils/Honeypot.js';
import { RagnarokContainer } from '../utils/Util.js';

/**
 * Discord.js MessageBulkDelete event handler.
 */
@Discord()
export class MessageBulkDelete {
    /**
     * Executes when the MessageBulkDelete event is emitted.
     * @param messages
     * @param client - The Discord client.
     */
    @On({ event: Events.MessageBulkDelete })
    async onMessageDelete([messages]: ArgsOf<'messageDeleteBulk'>, client: Client) {
        for (const id of messages.keys()) {
            forgetGameBoard(id);
        }
        if (!messages.first()) {
            return;
        }

        const guild = client.guilds.cache.get(messages.first()?.guildId ?? '');
        if (!guild) {
            return;
        }

        const channel = guild.channels.cache.get(messages.first()!.channelId);
        if (!channel) {
            return;
        }

        if (messages.some((message) => !message.author || message.author.id === client.user?.id)) {
            await clearDeletedHoneypotWarning(guild.id, channel.id, [...messages.keys()]);
        }

        // If logging is enabled, send an embed to the set channel
        const logging = await Logging.findOne({ GuildId: guild.id });
        if (logging?.ChannelId) {
            const channelId = logging.ChannelId;
            // Fetch the logging channel
            const chn =
                guild.channels.cache.get(channelId) ?? (await guild.channels.fetch(channelId));

            // Check if the channel exists, is a text channel, and has the necessary permissions to send messages
            if (
                chn &&
                chn.type === ChannelType.GuildText &&
                chn
                    .permissionsFor(chn.guild.members.me!)
                    .has(PermissionsBitField.Flags.SendMessages)
            ) {
                const container = RagnarokContainer(
                    'Messages Deleted',
                    `**Bulk Delete in ${channel}, ${messages.size} messages deleted**`
                );
                await chn.send({
                    allowedMentions: { parse: [] },
                    components: [container],
                    flags: MessageFlags.IsComponentsV2,
                });
            }
        }
    }
}
