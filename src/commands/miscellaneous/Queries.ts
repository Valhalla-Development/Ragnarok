import { Category } from '@discordx/utilities';
import {
    type AnySelectMenuInteraction,
    ApplicationCommandOptionType,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    SeparatorSpacingSize,
    StringSelectMenuBuilder,
    TextDisplayBuilder,
    type User,
} from 'discord.js';
import { ButtonComponent, Discord, SelectMenuComponent, Slash, SlashOption } from 'discordx';
import { config } from '../../config/Config.js';
import {
    getAIGuildPersona,
    getAIUserPersona,
    getAiUserData,
    isAIAdmin,
    isAIStaff,
    resetAICooldown,
    resetAIHistory,
    setAIBlacklist,
    setAIUserPersona,
    setAIWhitelist,
} from '../../utils/ai/Index.js';
import { friendly, personas } from '../../utils/ai/personas/Index.js';

const USE_SERVER_DEFAULT_VALUE = 'server_default';

function hasStaffAccess(
    interaction: CommandInteraction | ButtonInteraction | AnySelectMenuInteraction
): boolean {
    const roles = interaction.member?.roles;
    const ids = roles && 'cache' in roles ? Array.from(roles.cache.keys()) : roles;
    return isAIStaff(ids, interaction.user.id);
}

function personaIdToLabel(id: string): string {
    return id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\b\w/g, (c) => c.toUpperCase());
}

@Discord()
@Category('Miscellaneous')
export class Queries {
    private async buildPayload(
        interaction: CommandInteraction | ButtonInteraction | AnySelectMenuInteraction,
        target: User,
        actionNotice?: string
    ) {
        // Bind controls to the original viewer and target without retaining messages in memory.
        const invokerId = interaction.user.id;
        const suffix = `${invokerId}:${target.id}`;
        const data = await getAiUserData(target.id);
        const maxLimit = Math.max(1, Number(config.MAX_AI_QUERIES_LIMIT || 30));
        const isAdminUser = isAIAdmin(target.id);
        const unlimited = isAdminUser || data?.whitelisted;
        const activeWindow = data && data.expiration > Date.now();
        const remaining = activeWindow ? data.queriesRemaining : maxLimit;
        const privilege = isAdminUser ? '👑 AI Admin' : '👤 Standard User';

        const details = [
            `## 👤 ${target.displayName}`,
            `> **Privilege:** ${privilege}`,
            '',
            `- **Total Queries:** \`${(data?.totalQueries ?? 0).toLocaleString()}\``,
            unlimited
                ? '- **Queries Remaining:** `Unlimited`'
                : `- **Queries Remaining:** \`${remaining}/${maxLimit}\``,
        ];

        if (!isAdminUser) {
            const quotaProfile = data?.blacklisted
                ? '⛔ Blacklisted'
                : data?.whitelisted
                  ? '✅ Whitelisted'
                  : '🟡 Standard';
            details.splice(2, 0, `> **Quota Profile:** ${quotaProfile}`);
            if (activeWindow && !(unlimited || data.blacklisted)) {
                details.push(`- **Cooldown Reset:** <t:${Math.floor(data.expiration / 1000)}:R>`);
            }
        }

        const container = new ContainerBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent('# 🤖 AI Query Checker'))
            .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(details.join('\n')));

        if (actionNotice) {
            container
                .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(`> ${actionNotice}`));
        }

        if (invokerId === target.id) {
            const userPersona = data ? await getAIUserPersona(invokerId) : null;
            const personaId =
                userPersona ??
                (interaction.guildId ? await getAIGuildPersona(interaction.guildId) : friendly.id);
            const label = personaIdToLabel((personas[personaId] ?? friendly).id);
            const personaLines = [
                `> **AI Persona:** ${label}`,
                '> Choose a persona or "Use server/default" to follow the server default.',
                '> **⚠️** Changing your persona or resetting history clears your conversations across all servers.',
            ];
            const personaOptionsList = Object.entries(personas)
                .map(([value, p]) => ({
                    default: value === personaId && userPersona !== null,
                    description: p.description,
                    label: personaIdToLabel(p.id),
                    value,
                }))
                .sort((a, b) => a.label.localeCompare(b.label));
            container
                .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(personaLines.join('\n'))
                )
                .addActionRowComponents((row) =>
                    row.addComponents(
                        new StringSelectMenuBuilder()
                            .setCustomId(`aiq:persona:${invokerId}`)
                            .setPlaceholder('Choose persona…')
                            .setMinValues(1)
                            .setMaxValues(1)
                            .addOptions(
                                {
                                    default: userPersona === null,
                                    description: "Follow this server's default or global default",
                                    label: 'Use server/default',
                                    value: USE_SERVER_DEFAULT_VALUE,
                                },
                                ...personaOptionsList
                            )
                    )
                );
        }

        const resetHistory = new ButtonBuilder()
            .setCustomId(`aiq:reset-history:${suffix}`)
            .setLabel('Reset History')
            .setStyle(ButtonStyle.Secondary)
            .setEmoji('🧹');
        const actionButtons = [resetHistory];

        if (hasStaffAccess(interaction) && !isAdminUser) {
            actionButtons.unshift(
                new ButtonBuilder()
                    .setCustomId(`aiq:reset:${suffix}`)
                    .setLabel('Reset Cooldown')
                    .setStyle(ButtonStyle.Secondary)
                    .setEmoji('♻️')
            );
            actionButtons.push(
                new ButtonBuilder()
                    .setCustomId(`aiq:${data?.blacklisted ? 'unblacklist' : 'blacklist'}:${suffix}`)
                    .setLabel(data?.blacklisted ? 'Unblacklist' : 'Blacklist')
                    .setStyle(ButtonStyle.Secondary)
                    .setEmoji(data?.blacklisted ? '✅' : '⛔')
            );
            actionButtons.push(
                new ButtonBuilder()
                    .setCustomId(`aiq:${data?.whitelisted ? 'unwhitelist' : 'whitelist'}:${suffix}`)
                    .setLabel(data?.whitelisted ? 'Unwhitelist' : 'Whitelist')
                    .setStyle(ButtonStyle.Secondary)
                    .setEmoji(data?.whitelisted ? '✅' : '⭐')
                    .setDisabled(!isAIAdmin(invokerId))
            );
        }

        container
            .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
            .addActionRowComponents((row) => row.addComponents(...actionButtons));

        return {
            allowedMentions: { parse: [] as never[] },
            components: [container],
        };
    }

    @Slash({ description: 'Check AI query usage for yourself or another user.' })
    async queries(
        @SlashOption({
            description: 'Optional user to inspect',
            name: 'user',
            required: false,
            type: ApplicationCommandOptionType.User,
        })
        targetUser: User | undefined,
        interaction: CommandInteraction
    ): Promise<void> {
        const target = targetUser ?? interaction.user;
        if (target.id !== interaction.user.id && !hasStaffAccess(interaction)) {
            await interaction.reply({
                content: 'You can only inspect your own AI query stats.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await interaction.editReply({
            ...(await this.buildPayload(interaction, target)),
            flags: MessageFlags.IsComponentsV2,
        });
    }

    @SelectMenuComponent({ id: /^aiq:persona:\d+$/ })
    async onPersonaSelect(interaction: AnySelectMenuInteraction): Promise<void> {
        if (!interaction.isStringSelectMenu()) {
            return;
        }
        if (interaction.customId !== `aiq:persona:${interaction.user.id}`) {
            await interaction.reply({
                content: 'Run `/queries` to change your own persona.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        await interaction.deferUpdate();
        const [value] = interaction.values;
        if (!value || (value !== USE_SERVER_DEFAULT_VALUE && !Object.hasOwn(personas, value))) {
            return;
        }
        const next = value === USE_SERVER_DEFAULT_VALUE ? null : value;
        const current = await getAIUserPersona(interaction.user.id);
        let notice = 'Your preference is unchanged. Your history was kept.';
        if (current !== next) {
            await setAIUserPersona(interaction.user.id, next);
            await resetAIHistory(interaction.user.id);
            notice = '✅ Preference saved. Your AI history was cleared.';
        }
        await interaction.editReply(await this.buildPayload(interaction, interaction.user, notice));
    }

    @ButtonComponent({
        id: /^aiq:(reset-history|reset|blacklist|unblacklist|whitelist|unwhitelist):\d+:\d+$/,
    })
    async onAction(interaction: ButtonInteraction): Promise<void> {
        const [, action, ownerId, targetId] = interaction.customId.split(':');
        // Role membership may have changed since the panel was opened.
        const selfReset = action === 'reset-history' && targetId === interaction.user.id;
        const staffAction =
            hasStaffAccess(interaction) &&
            targetId &&
            (action === 'reset-history' || !isAIAdmin(targetId));
        const adminAction = action === 'whitelist' || action === 'unwhitelist';
        if (
            !targetId ||
            ownerId !== interaction.user.id ||
            !(selfReset || staffAction) ||
            (adminAction && !isAIAdmin(ownerId))
        ) {
            await interaction.reply({
                content: 'You cannot use this control. Run `/queries` to refresh your permissions.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        await interaction.deferUpdate();
        const target =
            targetId === ownerId
                ? interaction.user
                : await interaction.client.users.fetch(targetId);
        let notice: string;
        switch (action) {
            case 'reset-history':
                await resetAIHistory(targetId);
                notice = '🧹 History reset.';
                break;
            case 'reset':
                await resetAICooldown(targetId);
                notice = '✅ Cooldown reset.';
                break;
            case 'blacklist':
            case 'unblacklist':
                await setAIBlacklist(targetId, action === 'blacklist');
                notice =
                    action === 'blacklist'
                        ? '⛔ User blacklisted from AI.'
                        : '✅ User removed from blacklist.';
                break;
            case 'whitelist':
            case 'unwhitelist':
                await setAIWhitelist(targetId, action === 'whitelist');
                notice =
                    action === 'whitelist'
                        ? '⭐ User whitelisted for AI.'
                        : '✅ User removed from whitelist.';
                break;
            default:
                return;
        }
        await interaction.editReply(await this.buildPayload(interaction, target, notice));
    }
}
