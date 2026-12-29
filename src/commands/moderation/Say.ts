import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ChannelType,
    type CommandInteraction,
    codeBlock,
    MessageFlags,
    PermissionsBitField,
    type TextChannel,
} from 'discord.js';
import { Discord, Guard, Slash, SlashOption } from 'discordx';
import { UserHasPerm } from '../../guards/UserHasPerm.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Moderation')
export class Say {
    /**
     * Send a message as the bot
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param input - The message to send
     * @param channel - The channel to send the message in (optional)
     */
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.ManageMessages],
        description: 'Send a message as the bot',
    })
    @Guard(UserHasPerm([PermissionsBitField.Flags.ManageMessages]))
    async say(
        @SlashOption({
            description: 'The message to send',
            maxLength: 100,
            minLength: 2,
            name: 'input',
            required: true,
            type: ApplicationCommandOptionType.String,
        })
        input: string,
        @SlashOption({
            description: 'The channel to send the message in (optional)',
            channelTypes: [ChannelType.GuildText],
            name: 'channel',
            type: ApplicationCommandOptionType.Channel,
        })
        channel: TextChannel | undefined,
        interaction: CommandInteraction
    ): Promise<void> {
        const targetChannel = channel ?? interaction.channel;
        if (!interaction.inCachedGuild() || targetChannel?.type !== ChannelType.GuildText) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Please choose a server text channel.',
                true
            );
            return;
        }

        const required = [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
        ];
        if (
            !interaction.member
                .permissionsIn(targetChannel)
                .has([...required, PermissionsBitField.Flags.ManageMessages])
        ) {
            await RagnarokComponent(
                interaction,
                'Error',
                'You need permission to view, send and manage messages in the destination channel.',
                true
            );
            return;
        }
        if (!interaction.guild.members.me?.permissionsIn(targetChannel).has(required)) {
            await RagnarokComponent(
                interaction,
                'Error',
                'I need permission to view and send messages in the destination channel.',
                true
            );
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            await targetChannel.send({ content: input, allowedMentions: { parse: [] } });

            await RagnarokComponent(
                interaction,
                'Success',
                `The following message has been posted in ${targetChannel}\n\n${codeBlock('text', input)}`,
                true
            );
        } catch {
            await RagnarokComponent(
                interaction,
                'Error',
                'Could not send that message. Check my channel permissions.',
                true
            );
        }
    }
}
