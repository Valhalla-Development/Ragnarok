import { ApplicationCommandType, type UserContextMenuCommandInteraction } from 'discord.js';
import { ContextMenu, Discord } from 'discordx';
import { LevelCommand } from '../commands/fun/Level.js';

@Discord()
export class LevelContext {
    /** Show the same rank card as /level for the selected server member. */
    @ContextMenu({
        name: 'Level',
        type: ApplicationCommandType.User,
    })
    async levelContext(interaction: UserContextMenuCommandInteraction): Promise<void> {
        await LevelCommand.showCard(interaction, interaction.targetMember);
    }
}
