import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, registerFont } from 'canvas';
import {
    AttachmentBuilder,
    ChannelType,
    Events,
    MessageFlags,
    PermissionsBitField,
} from 'discord.js';
import { type ArgsOf, type Client, Discord, On } from 'discordx';
import ordinal from 'ordinal';
import { isPublicRole } from '../guards/PublicRole.js';
import AutoRole from '../mongo/AutoRole.js';
import Logging from '../mongo/Logging.js';
import Welcome from '../mongo/Welcome.js';
import { log } from '../utils/Console.js';
import { RagnarokContainer, updateStatus } from '../utils/Util.js';

registerFont('./assets/canvas/fonts/Handlee-Regular.ttf', {
    family: 'Handlee',
});

registerFont('./assets/canvas/fonts/Montserrat-SemiBold.ttf', {
    family: 'Montserrat',
});

// All members share the same immutable background. Retry on the next join if loading fails.
let welcomeBackground: ReturnType<typeof loadImage> | undefined;

function getWelcomeBackground() {
    welcomeBackground ??= readFile(path.join(process.cwd(), 'assets/canvas/images/Welcome.png'))
        .then((data) => loadImage(data))
        .catch((error: unknown) => {
            welcomeBackground = undefined;
            throw error;
        });
    return welcomeBackground;
}

/**
 * Discord.js GuildMemberAdd event handler.
 */
@Discord()
export class GuildMemberAdd {
    /**
     * Executes when the GuildMemberAdd event is emitted.
     * @param member
     * @param client - The Discord client.
     * @returns void
     */
    @On({ event: Events.GuildMemberAdd })
    async onGuildMemberAdd([member]: ArgsOf<'guildMemberAdd'>, client: Client) {
        // Set activity
        updateStatus(client);

        async function sendWelcomeMessage() {
            const welcome = await Welcome.findOne({ GuildId: member.guild.id });

            const channel = welcome?.ChannelId
                ? member.guild.channels.cache.get(welcome.ChannelId)
                : null;
            if (
                channel?.type !== ChannelType.GuildText ||
                !member.guild.members.me
                    ?.permissionsIn(channel)
                    .has([
                        PermissionsBitField.Flags.ViewChannel,
                        PermissionsBitField.Flags.SendMessages,
                        PermissionsBitField.Flags.AttachFiles,
                    ])
            ) {
                return;
            }

            const canvas = createCanvas(700, 300);
            const ctx = canvas.getContext('2d');

            const background = await getWelcomeBackground();
            ctx.drawImage(background, 0, 0, canvas.width, canvas.height);

            // Bars
            ctx.globalAlpha = 0.75;
            ctx.fillStyle = '#000000';
            ctx.fillRect(-1, 7, 702, 52);
            ctx.fillRect(-1, 240, 702, 52);
            ctx.strokeStyle = '#ffffff';
            ctx.strokeRect(-1, 7, 702, 52);
            ctx.strokeRect(-1, 240, 702, 52);
            ctx.globalAlpha = 1;

            // Text
            ctx.font = '42px Handlee';
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText('Welcome to the server', canvas.width / 2, 45);

            ctx.font = '42px Handlee';
            ctx.fillText(`${member.user.displayName}`, canvas.width / 2, 280);

            ctx.font = '15px Montserrat';
            ctx.textAlign = 'left';
            ctx.fillText(
                `${ordinal(member.guild.memberCount - member.guild.members.cache.filter((mem: { user: { bot: boolean } }) => mem.user.bot).size)} member!`,
                3.5,
                45
            );

            // Avatar
            ctx.beginPath();
            ctx.arc(350, 150, 85, 0, Math.PI * 2, true);
            ctx.closePath();
            ctx.clip();

            const avatar = await loadImage(member.user.displayAvatarURL({ extension: 'png' }));

            ctx.drawImage(avatar, 265, 65, 170, 170);

            const attachment = new AttachmentBuilder(canvas.toBuffer(), { name: 'welcome.png' });

            await channel.send({ files: [attachment] });
        }

        async function addUserRole() {
            const autoRole = await AutoRole.findOne({ GuildId: member.guild.id });

            if (!autoRole?.Role) {
                return;
            }

            const role = member.guild.roles.cache.get(autoRole.Role);
            if (isPublicRole(role)) {
                await member.roles.add(role);
            }
        }

        // A failed welcome image or direct role change must not suppress the other join actions.
        await Promise.all([
            sendWelcomeMessage().catch((error: unknown) =>
                log.error('Could not send the welcome image', error)
            ),
            addUserRole().catch((error: unknown) =>
                log.error('Could not assign the join role', error)
            ),
        ]);

        // If logging is enabled, send an embed to the set channel
        const logging = await Logging.findOne({ GuildId: member.guild.id });
        if (logging?.ChannelId) {
            const channelId = logging.ChannelId;
            // Fetch the logging channel
            const channel =
                member.guild?.channels.cache.get(channelId) ??
                (await member.guild?.channels.fetch(channelId));

            // Check if the channel exists, is a text channel, and has the necessary permissions to send messages
            if (
                channel &&
                channel.type === ChannelType.GuildText &&
                channel
                    .permissionsFor(channel.guild.members.me!)
                    .has(PermissionsBitField.Flags.SendMessages)
            ) {
                const joinedAt = member.joinedTimestamp
                    ? `<t:${Math.round(member.joinedTimestamp / 1000)}> - (<t:${Math.round(
                          member.joinedTimestamp / 1000
                      )}:R>)`
                    : '`Unknown`';
                const container = RagnarokContainer(
                    'Member Joined',
                    [
                        `${member} - \`@${member.user.tag}${member.user.discriminator === '0' ? '' : `#${member.user.discriminator}`}\``,
                        `**Avatar:** ${member.user.displayAvatarURL()}`,
                        `**Account Age:** <t:${Math.round(member.user.createdTimestamp / 1000)}> - (<t:${Math.round(member.user.createdTimestamp / 1000)}:R>)`,
                        `**Joined:** ${joinedAt}`,
                        `**ID:** \`${member.user.id}\``,
                    ].join('\n')
                );

                // Send the embed to the logging channel
                if (channel) {
                    await channel.send({
                        allowedMentions: { parse: [] },
                        components: [container],
                        flags: MessageFlags.IsComponentsV2,
                    });
                }
            }
        }
    }
}
