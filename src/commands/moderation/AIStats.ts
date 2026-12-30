import { Category } from '@discordx/utilities';
import {
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    PermissionsBitField,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import { Discord, Slash } from 'discordx';
import { getAITopUsers, getAITotalQueryCount, isAIStaff } from '../../utils/ai/Index.js';

@Discord()
@Category('Moderation')
export class AIStats {
    @Slash({
        defaultMemberPermissions: [PermissionsBitField.Flags.ManageMessages],
        description: 'View AI usage statistics.',
    })
    async aistats(interaction: CommandInteraction): Promise<void> {
        const roles = interaction.member?.roles;
        const roleIds = roles && 'cache' in roles ? Array.from(roles.cache.keys()) : roles;
        const canView =
            interaction.guild && interaction.member && isAIStaff(roleIds, interaction.user.id);

        if (!canView) {
            await interaction.reply({
                allowedMentions: { parse: [] },
                content: '⚠️ Only AI staff can view usage stats.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        // Counts span all servers, so keep the entire report private to staff.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const [total, top] = await Promise.all([getAITotalQueryCount(), getAITopUsers(10)]);
        if (top.length === 0) {
            await interaction.editReply({
                allowedMentions: { parse: [] },
                content: 'No AI usage data found yet.',
            });
            return;
        }

        const lines = top.map(
            (entry, index) =>
                `\`${index + 1}\` <@${entry.userId}> · \`${entry.totalQueries.toLocaleString()}\``
        );

        const container = new ContainerBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent('# 📊 Global AI Usage'))
            .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        `> **Total Queries:** \`${total.toLocaleString()}\``,
                        '## 🏆 Top Users',
                        ...lines,
                    ].join('\n')
                )
            );

        await interaction.editReply({
            allowedMentions: { parse: [] },
            components: [container],
            flags: MessageFlags.IsComponentsV2,
        });
    }
}
