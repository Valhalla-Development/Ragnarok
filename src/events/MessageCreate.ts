import type { Message } from 'discord.js';
import {
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    Events,
    MediaGalleryBuilder,
    MessageFlags,
    PermissionsBitField,
    SectionBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from 'discord.js';
import type { ArgsOf, Client } from 'discordx';
import { Discord, On } from 'discordx';

import Dad from '../mongo/Dad.js';
import Honeypot from '../mongo/Honeypot.js';
import Rock from '../mongo/Rock.js';
import { buildAIGroupId, getAIChannelSettings, isAIEnabled, runAIChat } from '../utils/ai/Index.js';
import { log } from '../utils/Console.js';
import {
    editHoneypotWarningMessage,
    matchesHoneypotWarning,
    resolveHoneypotMode,
} from '../utils/Honeypot.js';
import {
    blockAdvertisement,
    canShareAcrossChannels,
    containsLink,
} from '../utils/MessagePolicy.js';
import { updateLevel } from '../utils/Util.js';

const dadCooldown = new Set<string>();
const dadCooldownSeconds = 10;

const rockCooldown = new Set<string>();
const rockCooldownSeconds = 10;

@Discord()
export class MessageCreate {
    /**
     * Handler for messageCreate event.
     * @param args - An array containing the interaction and client objects.
     * @param client - The Discord client.
     */
    @On({ event: Events.MessageCreate })
    async onMessage([message]: ArgsOf<'messageCreate'>, client: Client) {
        if (!message.guild || message.author.bot) {
            return;
        }

        /**
         * Honeypot trap channel: anyone posting in the configured channel is
         * actioned automatically (ban or softban) and their recent messages are deleted.
         * @returns Whether the message was posted in the honeypot channel.
         */
        async function honeypot(): Promise<boolean> {
            const honeypotData = await Honeypot.findOne({ GuildId: message.guild?.id });
            if (!honeypotData?.WarningMessageId || honeypotData.ChannelId !== message.channel.id) {
                return false;
            }

            const { member, guild } = message;
            if (!(member && guild) || member.id === guild.ownerId || !member.bannable) {
                return true;
            }

            // A deleted warning must never leave a silent trap, including after downtime.
            const warning = await message.channel.messages
                .fetch({ message: honeypotData.WarningMessageId, force: true })
                .catch(() => null);
            const mode = resolveHoneypotMode(honeypotData.Mode);
            if (
                !warning ||
                warning.author.id !== client.user?.id ||
                !matchesHoneypotWarning(warning, mode)
            ) {
                log.warn(
                    `Honeypot warning missing or outdated in channel ${message.channel.id}. Skipping action.`
                );
                return true;
            }

            let actionTaken = false;

            try {
                await member.ban({
                    deleteMessageSeconds: 604_800,
                    reason:
                        mode === 'softban'
                            ? 'Honeypot (softban): posted in trap channel'
                            : 'Honeypot: posted in trap channel',
                });
                actionTaken = true;

                if (mode === 'softban') {
                    await guild.members.unban(
                        member.id,
                        'Honeypot softban: reverse ban after purge'
                    );
                }
            } catch (error) {
                // Ban failed (role hierarchy or missing Ban Members permission), or the
                // softban unban failed after a successful ban.
                log.error(
                    actionTaken ? 'Honeypot softban reversal failed' : 'Honeypot ban failed',
                    error
                );
            }

            if (!actionTaken) {
                return true;
            }

            const updated = await Honeypot.findOneAndUpdate(
                { GuildId: guild.id, WarningMessageId: warning.id },
                { $inc: { ActionCount: 1 } },
                { returnDocument: 'after' }
            ).catch(() => null);

            if (updated?.ChannelId && updated.WarningMessageId) {
                await editHoneypotWarningMessage(guild, {
                    actionCount: updated.ActionCount ?? 0,
                    channelId: updated.ChannelId,
                    messageId: updated.WarningMessageId,
                    mode: resolveHoneypotMode(updated.Mode),
                });
            }
            return true;
        }
        if (await honeypot()) {
            return;
        }

        if (await blockAdvertisement(message)) {
            return;
        }

        /** Only copy content into a channel where it is safe for the entire audience. */
        async function linkTag() {
            const match =
                /https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{1,20})\/(\d{1,20})\/(\d{1,20})\b/.exec(
                    message.content
                );
            if (!(match && message.guild) || match[1] !== message.guild.id || !message.member) {
                return;
            }
            const [, , channelId, messageId] = match;
            const source = channelId ? message.guild.channels.cache.get(channelId) : undefined;
            if (
                !(
                    source?.isTextBased() &&
                    messageId &&
                    source
                        .permissionsFor(message.member)
                        .has([
                            PermissionsBitField.Flags.ViewChannel,
                            PermissionsBitField.Flags.ReadMessageHistory,
                        ])
                ) ||
                (source.id !== message.channelId && !canShareAcrossChannels(source))
            ) {
                return;
            }

            const res = await source.messages
                .fetch({ message: messageId, cache: false, force: true })
                .catch(() => null);
            if (!res) {
                return;
            }
            const authorAvatar = res.author.displayAvatarURL({ extension: 'png' });
            const validExtensions = ['gif', 'png', 'jpeg', 'jpg', 'webp'];
            const imageAttachment = res.attachments.find((attachment) => {
                const contentType = attachment.contentType?.toLowerCase() ?? '';
                if (contentType.startsWith('image/')) {
                    return true;
                }

                if (typeof attachment.width === 'number' && attachment.width > 0) {
                    return true;
                }

                const normalizedUrl = attachment.url.toLowerCase().split('?')[0] ?? '';
                const fileExtension = normalizedUrl.slice(normalizedUrl.lastIndexOf('.') + 1);
                return validExtensions.includes(fileExtension);
            });
            const normalizedText = res.content.trim();
            const hasTextContent = normalizedText.length > 0;
            const clippedText = hasTextContent
                ? normalizedText.slice(0, 900)
                : imageAttachment
                  ? '[Image attachment]'
                  : '[No text content]';
            const quotedBlock = clippedText
                .split('\n')
                .map((line) => `> ${line || ' '}`)
                .join('\n');
            const quoteLines = [
                '### 💬 Message Quote',
                `**Author:** <@${res.author.id}>`,
                `**Quoted by:** <@${message.author.id}>`,
                '',
                quotedBlock,
            ];
            let imageUrl: string | null = null;

            if (imageAttachment) {
                imageUrl = imageAttachment.url;
            }

            const summarySection = new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(quoteLines.join('\n'))
                )
                .setThumbnailAccessory(new ThumbnailBuilder().setURL(authorAvatar));

            const container = new ContainerBuilder()
                .addSectionComponents(summarySection)
                .addActionRowComponents((row) =>
                    row.addComponents(
                        new ButtonBuilder()
                            .setStyle(ButtonStyle.Link)
                            .setURL(match[0])
                            .setLabel('Jump to Message')
                            .setEmoji('🔗')
                    )
                );
            if (imageUrl) {
                container.addMediaGalleryComponents(
                    new MediaGalleryBuilder().addItems((item) => item.setURL(imageUrl!))
                );
            }
            await message.channel
                .send({
                    allowedMentions: { parse: [] },
                    components: [container],
                    flags: MessageFlags.IsComponentsV2,
                })
                .catch((error) => log.warn('Could not send message preview', error));
        }
        await linkTag();

        async function dadBot() {
            const messageContent = message.content.toLowerCase().trim();
            if (!(messageContent.startsWith('im ') || messageContent.startsWith("i'm "))) {
                return;
            }
            const key = `${message.guildId}:${message.author.id}`;
            if (!(await Dad.exists({ GuildId: message.guildId })) || dadCooldown.has(key)) {
                return;
            }
            const content = messageContent.split(' ').slice(1).join(' ');
            dadCooldown.add(key);
            setTimeout(() => dadCooldown.delete(key), dadCooldownSeconds * 1000).unref();

            switch (true) {
                case containsLink(messageContent):
                    await message.reply({ files: ['./assets/fun/dadNo.png'] });
                    break;
                case messageContent.startsWith('im dad') || messageContent.startsWith("i'm dad"):
                    await message.reply({ content: "No, I'm Dad!" });
                    break;
                case messageContent.includes('@everyone') || messageContent.includes('@here'):
                    await message.reply({ content: '<:pepebruh:987742251297931274>' });
                    break;
                default:
                    await message.reply({
                        allowedMentions: { parse: [], repliedUser: false },
                        content: `Hi ${content.slice(0, 1980)}, I'm Dad!`,
                    });
            }
        }
        await dadBot();

        async function rockBot() {
            const rockPhrase = /i\s*don'?t\s+like\s+this\s+rock/i;
            const key = `${message.guildId}:${message.author.id}`;
            if (!rockPhrase.test(message.content) || rockCooldown.has(key)) {
                return;
            }
            const rockData = await Rock.findOne({ GuildId: message.guildId });
            if (rockData?.Status === false || rockCooldown.has(key)) {
                return;
            }
            rockCooldown.add(key);
            setTimeout(() => rockCooldown.delete(key), rockCooldownSeconds * 1000).unref();
            await message.reply({ files: ['./assets/fun/sensitive.mov'] });
        }
        await rockBot();

        /**
         * AI chatbot (mention-based)
         */
        async function aiChatbot() {
            if (!(isAIEnabled() && client.user)) {
                return;
            }

            const hasExplicitBotMention = new RegExp(`<@!?${client.user.id}>`).test(
                message.content
            );
            if (!(hasExplicitBotMention || message.reference?.messageId)) {
                return;
            }
            // Most replies target other users. Avoid a message fetch when Discord supplied the author.
            const repliedUser = message.mentions.repliedUser;
            if (!hasExplicitBotMention && repliedUser && repliedUser.id !== client.user.id) {
                return;
            }
            let referencedMessage: Message | null = null;
            let isReplyingToBot = repliedUser?.id === client.user.id;
            let isReplyingToOtherUser = false;

            if (message.reference?.messageId && !isReplyingToBot) {
                referencedMessage = await message.channel.messages
                    .fetch(message.reference.messageId)
                    .catch(() => null);
                isReplyingToBot = referencedMessage?.author.id === client.user.id;
                isReplyingToOtherUser = Boolean(
                    referencedMessage?.author.id &&
                        referencedMessage.author.id !== client.user.id &&
                        referencedMessage.author.id !== message.author.id
                );
            }
            const isReplyingToSelf = referencedMessage?.author.id === message.author.id;

            if (!(hasExplicitBotMention || isReplyingToBot)) {
                return;
            }

            const settings = await getAIChannelSettings(message.guildId, message.channelId);
            if (!settings.allowed) {
                return;
            }

            // Clean current message of mentions
            const cleanedPrompt = message.content.replace(/<@!?\d+>/g, '').trim();

            // Process quoted message content with readable mention replacement
            const getQuotedContent = (msg: Message) => {
                if (!msg.content) {
                    return '[No text content]';
                }

                const processed = msg.content.replace(/<@!?(\d+)>/g, (match, id) => {
                    if (id === client.user?.id) {
                        return '';
                    }

                    const name =
                        msg.mentions.members?.get(id)?.displayName ??
                        msg.mentions.users.get(id)?.username;
                    return name ? `@${name}` : match;
                });

                return processed.replace(/\s+/g, ' ').trim() || '[No text content]';
            };

            const quotedContent = referencedMessage
                ? getQuotedContent(referencedMessage)
                : '[No text content]';

            // Build prompt based on context
            let prompt = '';

            if (hasExplicitBotMention && isReplyingToOtherUser && referencedMessage) {
                // Replying to another user with bot mention
                const instruction = `Reply target: "${quotedContent}" quoted from "${referencedMessage.author.displayName}"`;
                const addressNote =
                    '\n\nAddress your reply to the person quoted above, not to the person who sent this message. Do not output any preamble like "To the user..." or "To [name]:". Just reply directly as if talking to them.';

                prompt = `${cleanedPrompt || 'The user wants you to respond to the reply target.'}\n\n${instruction}${addressNote}`;
            } else if (isReplyingToSelf && referencedMessage) {
                // Preserve the question when a user mentions the bot on their own message.
                prompt = cleanedPrompt
                    ? `${cleanedPrompt}\n\nQuoted message: ${quotedContent}`
                    : quotedContent;
            } else {
                // Direct message to bot
                prompt = cleanedPrompt;
            }

            if (prompt.length < 2) {
                return;
            }

            await message.channel.sendTyping().catch(() => null);

            const groupId = buildAIGroupId({
                channelId: message.channel.id,
                guildId: message.guild?.id,
                threadId: message.channel.isThread() ? message.channel.id : null,
                userId: message.author.id,
            });

            const result = await runAIChat({
                botName: message.guild?.members.me?.displayName ?? client.user?.displayName,
                displayName: message.member?.displayName ?? message.author.displayName,
                groupId,
                personaId: settings.personaId,
                prompt,
                userId: message.author.id,
            });

            if (!result.ok) {
                await message.reply({
                    allowedMentions: { parse: [], repliedUser: false },
                    content: result.message,
                });
                return;
            }

            const [first, ...rest] = result.chunks;
            const shouldReplyToReferenced =
                referencedMessage &&
                ((hasExplicitBotMention && isReplyingToOtherUser) || isReplyingToSelf);
            if (shouldReplyToReferenced && referencedMessage) {
                await message.channel.send({
                    allowedMentions: { parse: [], repliedUser: false },
                    content: first,
                    reply: { messageReference: referencedMessage.id },
                });
            } else {
                await message.reply({
                    allowedMentions: { parse: [], repliedUser: false },
                    content: first,
                });
            }
            for (const content of rest) {
                await message.channel.send({ allowedMentions: { parse: [] }, content });
            }
        }
        await aiChatbot().catch(() => {
            log.warn('Could not complete the AI message reply.');
        });

        /**
         * Easter Eggs
         */
        if (message.content.includes('(╯°□°)╯︵ ┻━┻')) {
            await message.reply({
                content: 'Leave my table alone!\n┬─┬ ノ( ゜-゜ノ)',
            });
        }

        /**
         * Update Level module
         */
        await updateLevel(message);
    }
}
