import {
    ApplicationCommandType,
    MessageFlags,
    type UserContextMenuCommandInteraction,
} from 'discord.js';
import { ContextMenu, Discord } from 'discordx';
import { lookupBirthday } from '../utils/Birthday.js';
import { RagnarokComponent } from '../utils/Util.js';

@Discord()
export class BirthdayContext {
    /**
     * View the birthday of the author of the interaction or a specified user.
     * @param interaction - The command interaction
     * @param client - The Discord client.
     */
    @ContextMenu({
        name: 'Birthday',
        type: ApplicationCommandType.User,
    })
    async birthdayContext(interaction: UserContextMenuCommandInteraction): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await lookupBirthday(
            interaction.guild!.id,
            interaction.targetMember ? interaction.targetId : undefined
        );
        await RagnarokComponent(interaction, result.title, result.message, true);
    }
}
