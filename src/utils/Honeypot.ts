import {
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    ComponentType,
    ContainerBuilder,
    type Guild,
    type Message,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import Honeypot from '../mongo/Honeypot.js';

export type HoneypotMode = 'ban' | 'softban';

/**
 * Normalizes a stored mode value to a valid HoneypotMode, defaulting to 'ban'.
 * @param mode - The raw mode value from the database.
 */
export function resolveHoneypotMode(mode?: string | null): HoneypotMode {
    return mode === 'softban' ? 'softban' : 'ban';
}

function warningText(mode: HoneypotMode): string {
    const actionLine =
        mode === 'softban'
            ? '## ⛔ Sending any message in this channel triggers an **immediate soft ban**.'
            : '## ⛔ Sending any message in this channel triggers an **immediate ban**.';

    const consequenceLine =
        mode === 'softban'
            ? '> You will be removed from the server and your recent messages purged.'
            : '> You will be permanently banned and your recent messages purged.';

    return [
        actionLine,
        '',
        '> This channel is a trap for compromised and spam bots.',
        consequenceLine,
    ].join('\n');
}

// A Discord edit and a database write can fail independently. Only act on an
// active warning that describes exactly the consequence we are about to apply.
export function matchesHoneypotWarning(message: Message, mode: HoneypotMode): boolean {
    return message.components.some(
        (container) =>
            container.type === ComponentType.Container &&
            container.components.some(
                (part) =>
                    part.type === ComponentType.TextDisplay && part.content === warningText(mode)
            ) &&
            container.components.some(
                (part) =>
                    part.type === ComponentType.ActionRow &&
                    part.components.some(
                        (button) =>
                            button.type === ComponentType.Button &&
                            button.customId === 'honeypot:counter'
                    )
            )
    );
}

/**
 * Builds the honeypot warning container with mode-aware copy and a live counter button.
 * @param actionCount - Number of successful honeypot actions taken in this guild.
 * @param mode - The configured action mode.
 */
export function buildHoneypotWarningContainer(
    actionCount: number,
    mode: HoneypotMode
): ContainerBuilder {
    const header = new TextDisplayBuilder().setContent('# 🍯 Honeypot - Do NOT Post Here');

    const warning = new TextDisplayBuilder().setContent(warningText(mode));

    const counterButton = new ButtonBuilder()
        .setCustomId('honeypot:counter')
        .setLabel(`🍯 Caught: ${actionCount.toLocaleString('en')}`)
        .setStyle(ButtonStyle.Secondary);

    return new ContainerBuilder()
        .setAccentColor(0xf1_c4_0f)
        .addTextDisplayComponents(header)
        .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Large))
        .addTextDisplayComponents(warning)
        .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
        .addActionRowComponents((row) => row.addComponents(counterButton));
}

/**
 * Edits an existing honeypot warning message so its copy and counter stay accurate.
 * Clears the stored WarningMessageId when the message no longer exists.
 */
export async function editHoneypotWarningMessage(
    guild: Guild,
    options: {
        actionCount: number;
        channelId: string;
        messageId: string;
        mode: HoneypotMode;
    }
): Promise<boolean> {
    try {
        const channel =
            guild.channels.cache.get(options.channelId) ??
            (await guild.channels.fetch(options.channelId));
        if (!channel || channel.type !== ChannelType.GuildText) {
            return false;
        }

        const warningMessage = await channel.messages.fetch(options.messageId);
        await warningMessage.edit({
            components: [buildHoneypotWarningContainer(options.actionCount, options.mode)],
            flags: MessageFlags.IsComponentsV2,
        });
        return true;
    } catch (error) {
        if ((error as { code?: number }).code === 10_008) {
            await clearDeletedHoneypotWarning(guild.id, options.channelId, [options.messageId]);
        }
        return false;
    }
}

/** Match the exact warning so an old deletion cannot pause a newly armed channel. */
export async function clearDeletedHoneypotWarning(
    guildId: string,
    channelId: string,
    messageIds: string[]
): Promise<void> {
    await Honeypot.updateOne(
        { ChannelId: channelId, GuildId: guildId, WarningMessageId: { $in: messageIds } },
        { $set: { WarningMessageId: null } }
    );
}

/** Retire the previous warning once a replacement is active or the trap is disabled. */
export async function retireHoneypotWarning(
    guild: Guild,
    previous: { ChannelId?: string | null; WarningMessageId?: string | null } | null
): Promise<void> {
    if (!(previous?.ChannelId && previous.WarningMessageId)) {
        return;
    }
    const channel = guild.channels.cache.get(previous.ChannelId);
    if (channel?.type === ChannelType.GuildText) {
        // The old channel may already be gone or inaccessible.
        await channel.messages
            .edit(previous.WarningMessageId, {
                components: [
                    new TextDisplayBuilder().setContent(
                        'This honeypot warning is no longer active.'
                    ),
                ],
                flags: MessageFlags.IsComponentsV2,
            })
            .catch(() => null);
    }
}
