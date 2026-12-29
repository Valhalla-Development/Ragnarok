import AIConfig from '../../mongo/AIConfig.js';

/** Check channel access and the server persona against the same settings snapshot. */
export async function getAIChannelSettings(guildId: string | null | undefined, channelId: string) {
    const cfg = guildId ? await AIConfig.findOne({ GuildId: guildId }).lean().exec() : null;
    const allowedChannels = cfg?.AllowedChannelIds ?? [];
    const enabled = cfg?.Enabled !== false;
    return {
        allowed: enabled && (allowedChannels.length === 0 || allowedChannels.includes(channelId)),
        allowedChannels,
        enabled,
        personaId: cfg?.PersonaId?.trim() || 'friendly',
    };
}

export async function getAIAllowedChannels(guildId: string): Promise<string[]> {
    const cfg = await AIConfig.findOne({ GuildId: guildId }).lean().exec();
    return (cfg?.AllowedChannelIds ?? []).map((id) => String(id));
}

export async function isAIGuildEnabled(guildId: string): Promise<boolean> {
    const cfg = await AIConfig.findOne({ GuildId: guildId }).lean().exec();
    return cfg?.Enabled !== false;
}

export async function setAIGuildEnabled(guildId: string, enabled: boolean): Promise<boolean> {
    await AIConfig.findOneAndUpdate(
        { GuildId: guildId },
        { $set: { Enabled: enabled, GuildId: guildId } },
        { upsert: true }
    ).exec();
    return enabled;
}

export async function clearAIAllowedChannels(guildId: string): Promise<void> {
    await AIConfig.findOneAndUpdate(
        { GuildId: guildId },
        { $set: { AllowedChannelIds: [], GuildId: guildId } },
        { upsert: true }
    ).exec();
}

export async function setAIAllowedChannels(
    guildId: string,
    channelIds: string[]
): Promise<string[]> {
    const unique = Array.from(new Set(channelIds)).slice(0, 25);
    await AIConfig.findOneAndUpdate(
        { GuildId: guildId },
        { $set: { AllowedChannelIds: unique, GuildId: guildId } },
        { upsert: true }
    ).exec();
    return unique;
}

export async function getAIGuildPersona(guildId: string): Promise<string> {
    const cfg = await AIConfig.findOne({ GuildId: guildId }).lean().exec();
    const id = cfg?.PersonaId?.trim();
    return id && id.length > 0 ? id : 'friendly';
}

export async function setAIGuildPersona(guildId: string, personaId: string): Promise<string> {
    const id = personaId.trim() && personaId.trim().length > 0 ? personaId.trim() : 'friendly';
    await AIConfig.findOneAndUpdate(
        { GuildId: guildId },
        { $set: { GuildId: guildId, PersonaId: id } },
        { upsert: true }
    ).exec();
    return id;
}
