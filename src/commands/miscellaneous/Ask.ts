import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    MessageFlags,
    PermissionFlagsBits,
} from 'discord.js';
import { type Client, Discord, Slash, SlashOption } from 'discordx';
import { buildAIGroupId, getAIChannelSettings, runAIChat } from '../../utils/ai/Index.js';

async function sendPrivateError(interaction: CommandInteraction, content: string) {
    const message = { allowedMentions: { parse: [] }, content };
    if (interaction.ephemeral) {
        await interaction.editReply(message);
        return;
    }
    // A public deferral cannot be changed to ephemeral by editing it.
    await interaction.deleteReply();
    await interaction.followUp({ ...message, flags: MessageFlags.Ephemeral });
}

@Discord()
@Category('Miscellaneous')
export class Ask {
    @Slash({ description: 'Ask the AI chatbot a question.' })
    async ask(
        @SlashOption({
            description: 'What do you want to ask?',
            maxLength: 2000,
            minLength: 2,
            name: 'query',
            required: true,
            type: ApplicationCommandOptionType.String,
        })
        query: string,
        @SlashOption({
            description: 'Only show you the answer and skip reading or saving bot chat history.',
            name: 'private',
            required: false,
            type: ApplicationCommandOptionType.Boolean,
        })
        privateReply: boolean | undefined,
        interaction: CommandInteraction,
        client: Client
    ): Promise<void> {
        const flags = privateReply ? MessageFlags.Ephemeral : undefined;
        await interaction.deferReply({ flags });
        const settings = await getAIChannelSettings(interaction.guildId, interaction.channelId);
        if (!settings.enabled) {
            await sendPrivateError(
                interaction,
                'AI is disabled for this server. Staff can enable it in the AI module of `/config`.'
            );
            return;
        }
        if (!settings.allowed) {
            const visible = settings.allowedChannels.filter((id) =>
                interaction.guild?.channels.cache
                    .get(id)
                    ?.permissionsFor(interaction.user)
                    ?.has(PermissionFlagsBits.ViewChannel)
            );
            const hint = visible.length
                ? `Try ${visible.map((id) => `<#${id}>`).join(', ')}.`
                : 'Ask a moderator where AI is available.';
            await sendPrivateError(interaction, `AI is disabled in this channel. ${hint}`);
            return;
        }

        const groupId = buildAIGroupId({
            channelId: interaction.channelId,
            guildId: interaction.guildId,
            threadId: interaction.channel?.isThread() ? interaction.channelId : null,
            userId: interaction.user.id,
        });
        const result = await runAIChat({
            botName:
                interaction.guild?.members.me?.displayName ??
                client.user?.displayName ??
                'Assistant',
            displayName: interaction.user.displayName,
            groupId,
            personaId: settings.personaId,
            privateReply,
            prompt: query,
            userId: interaction.user.id,
        });

        if (!result.ok) {
            await sendPrivateError(interaction, result.message);
            return;
        }

        const [first, ...rest] = result.chunks;
        await interaction.editReply({
            allowedMentions: { parse: [] },
            content: first,
        });
        for (const content of rest) {
            await interaction.followUp({ allowedMentions: { parse: [] }, content, flags });
        }
    }
}
