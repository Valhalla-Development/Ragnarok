import { codeBlock, Events, MessageFlags, type RepliableInteraction } from 'discord.js';
import { type ArgsOf, type Client, Discord, On } from 'discordx';
import { Error as MongoError } from 'mongoose';
import { config } from '../config/Config.js';
import { log } from '../utils/Console.js';
import { getTextChannel, handleError, RagnarokContainer, updateLevel } from '../utils/Util.js';

/** Keep component menus intact when a deferred update fails. */
async function reportFailure(interaction: RepliableInteraction, content: string) {
    if (interaction.replied) {
        return;
    }
    const response = { allowedMentions: { parse: [] }, content };
    if (!interaction.deferred) {
        await interaction.reply({ ...response, flags: MessageFlags.Ephemeral });
    } else if (
        interaction.isMessageComponent() ||
        (interaction.isModalSubmit() && interaction.isFromMessage())
    ) {
        await interaction.followUp({ ...response, flags: MessageFlags.Ephemeral });
    } else {
        await interaction.editReply(response);
    }
}

@Discord()
export class InteractionCreate {
    /**
     * Handler for interactionCreate event.
     * @param interaction - An array containing the interaction and client objects.
     * @param client - The Discord client.
     */
    @On({ event: Events.InteractionCreate })
    async onInteraction([interaction]: ArgsOf<'interactionCreate'>, client: Client) {
        if (interaction.isAutocomplete()) {
            try {
                await client.executeInteraction(interaction);
            } catch (error) {
                if (!interaction.responded) {
                    await interaction.respond([]).catch(() => null);
                }
                await handleError(client, error);
            }
            return;
        }
        if (!interaction.isRepliable()) {
            return;
        }

        try {
            if (!(interaction.guild && interaction.channel?.isTextBased())) {
                await reportFailure(interaction, 'Use this command in a server text channel.');
                return;
            }

            // Counter buttons are informational and have no command handler.
            if (interaction.isButton() && interaction.customId === 'honeypot:counter') {
                await interaction.deferUpdate();
                return;
            }

            const result = await client.executeInteraction(interaction);
            if (interaction.isCommand()) {
                if (result === null && !(interaction.deferred || interaction.replied)) {
                    await reportFailure(
                        interaction,
                        'This command is unavailable. Try /help for the current list.'
                    );
                    return;
                }
                // XP writes must never hold up the initial Discord acknowledgment.
                await updateLevel(interaction);
            }
        } catch (error) {
            if (error instanceof MongoError.VersionError) {
                await reportFailure(
                    interaction,
                    'Your data changed in another action. Refresh the panel and try again.'
                ).catch(() => null);
                return;
            }
            await reportFailure(
                interaction,
                'Something went wrong. Check the result before trying again.'
            ).catch(() => log.warn('Could not acknowledge the failed interaction'));
            await handleError(client, error);
            return;
        }

        if (config.ENABLE_LOGGING) {
            if (!interaction.isChatInputCommand()) {
                return;
            }

            const reply = interaction.ephemeral
                ? null
                : await interaction.fetchReply().catch(() => null);

            const jumpUrl =
                reply?.guildId && reply?.channelId && reply?.id
                    ? `https://discord.com/channels/${reply.guildId}/${reply.channelId}/${reply.id}`
                    : undefined;

            const nowInSeconds = Math.floor(Date.now() / 1000);
            // Options may contain private prompts, announcements or moderation details.
            const executedCommand = `/${interaction.commandName}`;

            const channelName =
                interaction.channel && 'name' in interaction.channel && interaction.channel.name
                    ? `#${interaction.channel.name}`
                    : `#${interaction.channelId}`;

            log.command({
                channel: channelName,
                command: executedCommand,
                guild: interaction.guild.name,
                jump: jumpUrl,
                latency: Date.now() - interaction.createdTimestamp,
                user: interaction.user.displayName,
                userUrl: `https://discord.com/users/${interaction.user.id}`,
            });

            const logContainer = RagnarokContainer(
                'Command Executed',
                [
                    `**👤 User:** ${interaction.user}`,
                    `**📅 Date:** <t:${nowInSeconds}:F>`,
                    `**📰 Interaction:** ${jumpUrl ?? `<#${interaction.channelId}>`}`,
                    '',
                    `**🖥️ Command**\n${codeBlock('kotlin', executedCommand)}`,
                ].join('\n')
            );

            // Channel logging
            if (config.COMMAND_LOGGING_CHANNEL) {
                const channel = await getTextChannel(client, config.COMMAND_LOGGING_CHANNEL);
                if (channel) {
                    channel
                        .send({
                            allowedMentions: { parse: [] },
                            components: [logContainer],
                            flags: MessageFlags.IsComponentsV2,
                        })
                        .catch((error: unknown) => {
                            log.error('Failed to send command log', error);
                        });
                }
            }
        }
    }
}
