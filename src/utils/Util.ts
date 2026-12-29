import {
    getTitleDetailsByName,
    getTitleDetailsByUrl,
    type ITitle,
    TitleMainType,
} from '@valhalladev/movier';
import axios from 'axios';
import {
    ActivityType,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    ChannelType,
    type ColorResolvable,
    type CommandInteraction,
    ContainerBuilder,
    codeBlock,
    type Interaction,
    type Message,
    MessageFlags,
    type ModalSubmitInteraction,
    PermissionsBitField,
    SectionBuilder,
    SeparatorSpacingSize,
    type StringSelectMenuInteraction,
    type TextChannel,
    TextDisplayBuilder,
    ThumbnailBuilder,
    type UserSelectMenuInteraction,
} from 'discord.js';
import type { Client } from 'discordx';
import mongoose from 'mongoose';
import { config, isValhallaEnabled } from '../config/Config.js';
import Balance from '../mongo/Balance.js';
import Level from '../mongo/Level.js';
import LevelConfig from '../mongo/LevelConfig.js';
import { log } from './Console.js';
import { ecoPrices } from './economy/Config.js';

const xpCooldown = new Set<string>();
const xpCooldownSeconds = 60;

function getPerMessagePayout(): number {
    const min = Math.min(ecoPrices.messaging.minPerMessage, ecoPrices.messaging.maxPerMessage);
    const max = Math.max(ecoPrices.messaging.minPerMessage, ecoPrices.messaging.maxPerMessage);
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function awardPerMessagePayout(interaction: Message, memberId: string): Promise<void> {
    const guildId = interaction.guild?.id;
    if (!guildId) {
        return;
    }

    const payout = getPerMessagePayout();
    if (payout <= 0) {
        return;
    }

    const idJoined = `${memberId}-${guildId}`;
    const claimNewUserAt = Date.now() + ecoPrices.claims.newUserTime;
    await Balance.collection.updateOne(
        { IdJoined: idJoined },
        [
            {
                $set: {
                    Bank: { $ifNull: ['$Bank', 500] },
                    Cash: { $add: [{ $ifNull: ['$Cash', 0] }, payout] },
                    ClaimNewUser: { $ifNull: ['$ClaimNewUser', claimNewUserAt] },
                    GuildId: { $ifNull: ['$GuildId', guildId] },
                    IdJoined: { $ifNull: ['$IdJoined', idJoined] },
                    Total: { $add: [{ $ifNull: ['$Total', 500] }, payout] },
                    UserId: { $ifNull: ['$UserId', memberId] },
                },
            },
        ],
        { upsert: true }
    );
}

/**
 * Capitalises the first letter of each word in a string.
 * @param str - The string to be capitalised.
 * @returns The capitalised string.
 */
export const capitalise = (str: string): string => str.replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Returns a modified color value based on the input.
 * If the input color value is black (#000000), it is replaced with a red shade (#A10000).
 * Otherwise, the input value is returned unchanged.
 * @param me - The color value to modify, should be of type string
 * @returns The modified color value as a `ColorResolvable`
 */
export function color(me: string): ColorResolvable {
    if (me === '#000000') {
        return '#A10000' as ColorResolvable;
    }
    return me as ColorResolvable;
}

/**
 * Deletes a message after a specified amount of time if the bot has the `Manage Messages` permission.
 * @param message The message to delete.
 * @param time The amount of time in milliseconds to wait before deleting the message.
 * @returns A Promise that resolves when the message is deleted, or rejects if the message could not be deleted.
 * @throws TypeError if the `message` parameter is not a valid Message object.
 */
export async function messageDelete(message: Message, time: number): Promise<void> {
    try {
        // Check if the bot has the Manage Messages permission
        const botMember = message.guild?.members.cache.get(message.client.user.id);
        if (botMember?.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
            // Create a Promise object that resolves after the specified amount of time
            const promise = new Promise<void>((resolve) => {
                setTimeout(() => {
                    resolve();
                }, time);
            });

            // Wait for the Promise to resolve before continuing
            await promise;

            // Check if the message is deletable before attempting to delete it
            if (message.deletable) {
                await message.delete().catch((error: unknown) => {
                    // Ignore races where the message was already deleted (DiscordAPIError 10008)
                    const err = error as { code?: number; message?: string };
                    if (err.code === 10_008 || err.message?.includes('Unknown Message')) {
                        return;
                    }
                    throw error;
                });
            }
        }
    } catch (error) {
        // Handle any errors that occur during message deletion
        log.error('Failed to delete the message', error);
        throw error;
    }
}

/**
 * Deletes a message after a specified delay if it's deletable.
 * @param message - The message to delete.
 * @param time - The delay before deletion, in milliseconds.
 */
export function deletableCheck(message: Message, time: number): void {
    setTimeout(() => {
        message.delete().catch((error) => log.error('Failed to delete message', error));
    }, time);
}

/**
 * Fetches command IDs for both global and guild commands.
 * @param client - The Discord client instance
 * @returns Promise resolving to a record of command names to their IDs
 */
export async function getCommandIds(
    client: Client,
    guildId: string
): Promise<Record<string, string>> {
    if (!client.application) {
        throw new Error('Client application is not available');
    }

    const commandIds = new Map<string, string>();
    const isGuildOnly = client.botGuilds && client.botGuilds.length > 0;

    // Fetch global commands
    if (!isGuildOnly) {
        try {
            const globalCommands = await client.application.commands.fetch();
            for (const cmd of globalCommands.values()) {
                commandIds.set(cmd.name, cmd.id);
            }
        } catch (error) {
            log.warn('Could not fetch global commands', error);
        }
    }

    // Fetch guild commands
    const guild = client.guilds.cache.get(guildId);
    if (guild) {
        try {
            const guildCommands = await guild.commands.fetch();
            for (const cmd of guildCommands.values()) {
                commandIds.set(cmd.name, cmd.id);
            }
        } catch (error) {
            log.warn(`Could not fetch commands for guild ${guild.name}`, error);
        }
    }

    return Object.fromEntries(commandIds);
}

/**
 * Connects to the MongoDB database and sets up event listeners for the connection.
 * @returns A promise that resolves with void when the connection is established.
 */
export async function loadMongoEvents(): Promise<void> {
    try {
        await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: 30_000 });
        log.ok('[Database Status] Connected');
    } catch (err) {
        log.error('[Database Status] Mongo connection failed', err);
        throw err;
    }

    mongoose.connection.on('connecting', () => {
        log.info('[Database Status] Connecting');
    });

    mongoose.connection.on('connected', () => {
        log.ok('[Database Status] Connected');
    });

    mongoose.connection.on('error', (err) => {
        log.error('[Database Status] Mongo connection failed', err);
    });

    mongoose.connection.on('disconnected', () => {
        log.warn('[Database Status] Disconnected');
    });
}

/**
 * Fetches and returns details of content based on the provided URL.
 * @param url - The URL of the content.
 * @param type - Type of request, either search by name, or by url
 * @returns A promise that resolves to content details or undefined if the data is not available.
 */
export async function getContentDetails(url: string, type: 'name' | 'url') {
    try {
        let data: ITitle | undefined;

        // Attempt to fetch the content data
        if (type === 'url') {
            data = await getTitleDetailsByUrl(url);
        }

        if (type === 'name') {
            data = await getTitleDetailsByName(url, {
                tmdbReadAccessToken: config.TMDB_READ_ACCESS_TOKEN,
            });
        }

        if (!data) {
            log.error('Content is not available');
            return; // Return early if data is not available
        }

        const contentType = {
            [TitleMainType.Movie]: 'Movie',
            [TitleMainType.Series]: 'Series',
            [TitleMainType.SeriesEpisode]: 'Series Episode',
            [TitleMainType.TVSpecial]: 'TV Special',
            [TitleMainType.TVShort]: 'TV Short',
            [TitleMainType.TVMovie]: 'TV Movie',
            [TitleMainType.Video]: 'Video',
        };

        // https://paste.valhalladev.org/eyeromubih.yaml | https://www.imdb.com/title/tt8772262/

        // Extract relevant details from the data
        return {
            cast: data.casts
                .slice(0, 3)
                .map((cast) => cast.name)
                .join(', '),
            director: data.directors[0]?.name,
            genres: capitalise(data.genres.join(', ')),
            id: data.mainSource.sourceId,
            image: data.posterImage.url,
            plot: data.plot,
            productionCompany: data.productionCompanies[0]?.name,
            rating: data.mainRate.rate,
            runtime: data.runtime,
            title: data.name,
            totalVotes: data.mainRate.votesCount,
            trailers: data.trailers,
            type: contentType[data.mainType],
            url: data.mainSource.sourceUrl,
            year: data.titleYear,
        };
    } catch (error) {
        log.error('Failed to fetch content data', error);
    }
}

/**
 * Creates and sends a components-based message (Components V2) in response to an interaction.
 * @param interaction - The interaction that triggered the function.
 * @param type - The type of the interaction.
 * @param content - The content of the message.
 * @param ephemeral - Whether the interaction response should be ephemeral.
 * @returns - A promise that resolves when the interaction is replied to.
 */
export async function RagnarokComponent(
    interaction:
        | CommandInteraction
        | ButtonInteraction
        | StringSelectMenuInteraction
        | ModalSubmitInteraction
        | UserSelectMenuInteraction,
    type: string,
    content: string,
    ephemeral = false
) {
    const lowerType = type.toLowerCase();
    const typeEmoji =
        lowerType.includes('error') || lowerType.includes('fail')
            ? '⛔'
            : lowerType.includes('warn')
              ? '⚠️'
              : lowerType.includes('success')
                ? '✅'
                : 'ℹ️';

    const tagLine = new TextDisplayBuilder().setContent(`**${typeEmoji} ${type}**`);
    const contentLine = new TextDisplayBuilder().setContent(content);

    const container = new ContainerBuilder()
        .addTextDisplayComponents(tagLine)
        .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(contentLine);

    const response = { allowedMentions: { parse: [] }, components: [container] };
    const flags = ephemeral
        ? MessageFlags.Ephemeral + MessageFlags.IsComponentsV2
        : MessageFlags.IsComponentsV2;

    try {
        // Visibility is fixed at deferReply. Discord rejects changing it in an edit.
        if (interaction.replied) {
            await interaction.followUp({ ...response, flags });
        } else if (interaction.deferred) {
            await interaction.editReply({ ...response, flags: MessageFlags.IsComponentsV2 });
        } else {
            await interaction.reply({ ...response, flags });
        }
    } catch (error) {
        log.error('Failed to send component response', error);
    }
}

/**
 * Builds a simple Components V2 container with a title and body text.
 * @param title - Heading shown at the top of the container.
 * @param body - Markdown body content.
 */
export function RagnarokContainer(title: string, body: string): ContainerBuilder {
    const header = new TextDisplayBuilder().setContent(`# ${title}`);
    const lines = body.split('\n');
    const avatarLineIndex = lines.findIndex((line) => line.startsWith('**Avatar:**'));
    const avatarUrlRaw =
        avatarLineIndex >= 0 ? lines[avatarLineIndex]?.replace('**Avatar:**', '').trim() : null;
    const avatarUrl = avatarUrlRaw && /^https?:\/\//.test(avatarUrlRaw) ? avatarUrlRaw : null;

    if (avatarLineIndex >= 0 && avatarUrl) {
        lines.splice(avatarLineIndex, 1);
    }

    const contentText = lines.join('\n').trim();
    const content = new TextDisplayBuilder().setContent(contentText.length > 0 ? contentText : '-');

    const container = new ContainerBuilder()
        .addTextDisplayComponents(header)
        .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small));

    if (avatarUrl) {
        const section = new SectionBuilder()
            .addTextDisplayComponents(content)
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl));
        container.addSectionComponents(section);
        return container;
    }

    return container.addTextDisplayComponents(content);
}

/**
 * Components V2 pagination helper (no custom :nav: handlers required).
 *
 * - Works for both Slash commands (replies) and Button interactions (edits the existing message)
 * - Pages are generated on-demand via `getPage(pageIndex)`
 * - Navigation lives in a normal ActionRow alongside the V2 container
 */
export async function paginationComponentsV2(
    interaction: CommandInteraction | ButtonInteraction,
    getPage: (pageIndex: number) => Promise<ContainerBuilder>,
    totalPages: number,
    options?: {
        initialPage?: number;
        timeoutMs?: number;
        emojis?: { prev?: string; home?: string; next?: string };
    }
): Promise<void> {
    const timeoutMs = options?.timeoutMs ?? 30_000;
    const emojis = {
        home: options?.emojis?.home ?? '🏠',
        next: options?.emojis?.next ?? '▶️',
        prev: options?.emojis?.prev ?? '◀️',
    };

    const safeTotalPages = Math.max(1, totalPages);
    const clamp = (n: number) => Math.min(Math.max(0, n), Math.max(0, safeTotalPages - 1));
    let currentPage = clamp(options?.initialPage ?? 0);

    // Unique-ish ids so multiple paginators don't collide
    const prefix = `pg:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
    const idPrev = `${prefix}:prev`;
    const idHome = `${prefix}:home`;
    const idNext = `${prefix}:next`;

    const prev = new ButtonBuilder()
        .setCustomId(idPrev)
        .setEmoji(emojis.prev)
        .setStyle(ButtonStyle.Secondary);

    const home = new ButtonBuilder()
        .setCustomId(idHome)
        .setEmoji(emojis.home)
        .setStyle(ButtonStyle.Primary);

    const next = new ButtonBuilder()
        .setCustomId(idNext)
        .setEmoji(emojis.next)
        .setStyle(ButtonStyle.Secondary);

    const applyNavState = () => {
        prev.setDisabled(currentPage === 0);
        home.setDisabled(currentPage === 0);
        next.setDisabled(currentPage >= safeTotalPages - 1);
    };

    const render = async () => {
        const page = await getPage(currentPage);
        // Only show pagination controls if there is more than 1 page
        if (safeTotalPages > 1) {
            applyNavState();
            page.addSeparatorComponents((separator) =>
                separator.setSpacing(SeparatorSpacingSize.Small)
            );
            // Put nav buttons "inside" the V2 container (not as a separate top-level row)
            page.addActionRowComponents((row) => row.addComponents(prev, home, next));
        }
        return {
            allowedMentions: { parse: [] },
            components: [page],
            flags: MessageFlags.IsComponentsV2 as number,
        };
    };

    // Initial render + acquire message to collect from
    let message: Message;
    let payload = await render();
    if (interaction.isButton()) {
        // Button interactions must be acknowledged. Prefer updating the original message;
        // fall back to editing if this interaction was already acknowledged elsewhere.
        if (interaction.deferred || interaction.replied) {
            await interaction.message.edit(payload);
        } else {
            await interaction.update(payload);
        }
        ({ message } = interaction);
    } else if (interaction.deferred || interaction.replied) {
        message = await interaction.editReply(payload);
    } else {
        const resp = await interaction.reply({ ...payload, withResponse: true });
        const msg = resp.resource?.message;
        if (!msg) {
            return;
        }
        message = msg;
    }

    // No need to collect button presses when there's only one page
    if (safeTotalPages <= 1) {
        return;
    }

    const filter = (i: Interaction) =>
        i.isButton() && [idPrev, idHome, idNext].includes(i.customId);

    const collector = message.createMessageComponentCollector({
        filter,
        time: timeoutMs,
    });

    const isPaginatorStillActive = (msg: Message): boolean => {
        const walk = (node: unknown): boolean => {
            if (Array.isArray(node)) {
                return node.some(walk);
            }
            if (!node || typeof node !== 'object') {
                return false;
            }

            const jsonNode =
                'toJSON' in node &&
                typeof (node as { toJSON?: () => unknown }).toJSON === 'function'
                    ? (node as { toJSON: () => unknown }).toJSON()
                    : node;
            if (!jsonNode || typeof jsonNode !== 'object') {
                return false;
            }

            const obj = jsonNode as { custom_id?: unknown; components?: unknown[] };
            if (
                typeof obj.custom_id === 'string' &&
                [idPrev, idHome, idNext].includes(obj.custom_id)
            ) {
                return true;
            }

            return Array.isArray(obj.components) ? obj.components.some(walk) : false;
        };

        return walk(msg.components as unknown[]);
    };

    let loading = false;
    collector.on('collect', async (button) => {
        if (button.user.id !== interaction.user.id) {
            await button
                .reply({
                    content: 'Run this command yourself to browse the pages.',
                    flags: MessageFlags.Ephemeral,
                })
                .catch(() => null);
            return;
        }

        if (loading) {
            await button.deferUpdate().catch(() => null);
            return;
        }
        loading = true;
        collector.resetTimer();
        const previousPage = currentPage;
        try {
            await button.deferUpdate();
            currentPage =
                button.customId === idHome
                    ? 0
                    : clamp(currentPage + (button.customId === idNext ? 1 : -1));
            const nextPage = await render();
            if (!collector.ended) {
                await button.editReply(nextPage);
                payload = nextPage;
            }
        } catch (error) {
            currentPage = previousPage;
            log.warn('Could not update the requested page', error);
        } finally {
            loading = false;
        }
    });

    collector.on('end', async () => {
        const latest = await message.fetch().catch(() => null);
        if (!(latest && isPaginatorStillActive(latest))) {
            return;
        }

        // Disable only this session's navigation. Rendering again resets button state
        // and can replace the page with different results after the timeout.
        prev.setDisabled(true);
        home.setDisabled(true);
        next.setDisabled(true);
        await latest.edit(payload).catch((error) => log.warn('Could not retire navigation', error));
    });
}

export async function updateLevel(interaction: Message | CommandInteraction) {
    const { guild, channel } = interaction;
    if (!guild || channel?.type !== ChannelType.GuildText) {
        return;
    }

    const user = 'author' in interaction ? interaction.author : interaction.user;
    if (user.bot) {
        return;
    }
    const key = `${user.id}-${guild.id}`;
    if (xpCooldown.has(key)) {
        return;
    }

    // Reserve before database work so simultaneous commands and messages share one award.
    xpCooldown.add(key);
    let awarded = false;
    try {
        const xpAdd = Math.floor(Math.random() * 11 + 15);
        const score = await Level.findOneAndUpdate(
            { IdJoined: key },
            {
                $inc: { Xp: xpAdd },
                $setOnInsert: { GuildId: guild.id, Level: 0, UserId: user.id },
            },
            { returnDocument: 'after', upsert: true }
        ).exec();
        awarded = true;
        if ('author' in interaction) {
            await awardPerMessagePayout(interaction, user.id).catch((error) =>
                log.error('Failed to credit message payout', error)
            );
        }

        const level = (score.Level ?? 0) + 1;
        const threshold = (5 / 6) * level * (2 * level * level + 27 * level + 91);
        if ((score.Xp ?? 0) < threshold) {
            return;
        }

        score.Level = level;
        await score.save();
        const me = guild.members.me;
        if (
            me &&
            channel.permissionsFor(me).has(PermissionsBitField.Flags.SendMessages) &&
            !(await LevelConfig.exists({ GuildId: guild.id }))
        ) {
            const announcement = await channel.send({
                allowedMentions: { parse: [] },
                content: `${user} has reached level **${level}**!`,
            });
            deletableCheck(announcement, 10_000);
        }
    } catch (error) {
        log.error('Failed to update level', error);
    } finally {
        if (awarded) {
            setTimeout(() => xpCooldown.delete(key), xpCooldownSeconds * 1000).unref();
        } else {
            xpCooldown.delete(key);
        }
    }
}

const STATUS_INTERVAL_MS = 15_000;
let lastStatusAt = 0;
let statusScheduled = false;
let queuedClient: Client | undefined;

/**
 * Updates the status of the Discord client with information about guilds and users.
 * @param client - The Discord client instance.
 */
export function updateStatus(client: Client) {
    queuedClient = client;
    const remaining = STATUS_INTERVAL_MS - (Date.now() - lastStatusAt);

    if (remaining > 0) {
        if (statusScheduled) {
            return;
        }
        statusScheduled = true;
        setTimeout(() => {
            statusScheduled = false;
            flushStatus();
        }, remaining);
        return;
    }

    flushStatus();
}

function flushStatus() {
    const client = queuedClient;
    queuedClient = undefined;
    if (!client) {
        return;
    }

    lastStatusAt = Date.now();
    client.user?.setActivity({
        name: `${client.guilds.cache.size.toLocaleString('en')} Guilds
            ${client.guilds.cache.reduce((a, b) => a + b.memberCount, 0).toLocaleString('en')} Users`,
        type: ActivityType.Watching,
    });
}

export async function getTextChannel(
    client: Client,
    channelId: string
): Promise<TextChannel | undefined> {
    const cached = client.channels.cache.get(channelId);
    if (cached?.type === ChannelType.GuildText) {
        return cached;
    }

    try {
        const fetched = await client.channels.fetch(channelId);
        if (fetched?.type === ChannelType.GuildText) {
            return fetched;
        }
    } catch (error) {
        log.error(`Failed to fetch channel ${channelId}`, error);
    }

    return undefined;
}

/**
 * Handles given error by logging it and optionally sending it to a Discord channel.
 * @param client - The Discord client instance
 * @param error - The unknown error
 */
export async function handleError(client: Client, error: unknown): Promise<void> {
    const normalizedError = error instanceof Error ? error : new Error(String(error));
    const errorStack = normalizedError.stack || normalizedError.message || String(error);

    log.error(normalizedError.message, normalizedError);

    if (!(config.ENABLE_LOGGING && config.ERROR_LOGGING_CHANNEL)) {
        return;
    }

    /**
     * Truncates the description if it exceeds the maximum length.
     * @param description - The description to truncate
     * @returns The truncated description
     */
    function truncateDescription(description: string): string {
        const maxLength = 3900;
        if (description.length <= maxLength) {
            return description;
        }
        const numTruncatedChars = description.length - maxLength;
        return `${description.slice(0, maxLength)}... ${numTruncatedChars} more`;
    }

    try {
        const channel = await getTextChannel(client, config.ERROR_LOGGING_CHANNEL!);
        if (!channel) {
            log.error(`Invalid logging channel ${config.ERROR_LOGGING_CHANNEL}`);
            return;
        }

        const typeOfError = normalizedError.name || 'Unknown Error';
        const timeOfError = `<t:${Math.floor(Date.now() / 1000)}>`;

        const fullString = [
            `From: \`${typeOfError}\``,
            `Time: ${timeOfError}`,
            '',
            'Error:',
            codeBlock('js', errorStack),
        ].join('\n');

        const container = RagnarokContainer('Error', truncateDescription(fullString));
        await channel.send({
            allowedMentions: { parse: [] },
            components: [container],
            flags: MessageFlags.IsComponentsV2,
        });
    } catch (sendError) {
        log.error('Failed to send the error log', sendError);
    }
}

/**
 * Scrambles the input word using the Fisher-Yates shuffle algorithm.
 * @param word - The input word to be scrambled.
 * @returns The scrambled word as a string.
 */
export function scrambleWord(word: string): string {
    const wordArray = word.split('');
    let currentIndex = wordArray.length;
    let temporaryValue: string;
    let randomIndex: number;

    // Fisher-Yates shuffle algorithm
    while (currentIndex !== 0) {
        randomIndex = Math.floor(Math.random() * currentIndex);
        currentIndex -= 1;

        temporaryValue = wordArray[currentIndex]!;
        wordArray[currentIndex] = wordArray[randomIndex]!;
        wordArray[randomIndex] = temporaryValue;
    }

    return wordArray.join('');
}

/**
 * Fetches a random word based on the input difficulty level, scrambles it, and retrieves its pronunciation, part of speech,
 * definition, and an example sentence from the Wordnik API.
 *
 * @param difficulty - The difficulty level of the word to be fetched: 'easy', 'medium', or 'hard'.
 * @returns A Promise that resolves to an object containing the original word, scrambled word, pronunciation, part of speech,
 * and an array of fields containing the definition and example sentence.
 */
export async function fetchAndScrambleWord(): Promise<{
    originalWord: string;
    scrambledWord: string;
    pronunciation: string;
    partOfSpeech: string;
    definition: string[];
    fieldArray: { name: string; value: string }[];
}> {
    if (!isValhallaEnabled()) {
        throw new Error('Valhalla word service is disabled (missing VALHALLA_API_KEY).');
    }
    const url = `${config.VALHALLA_API_URI}/wordEnhanced`;

    try {
        const response = await axios.get(url, {
            headers: { Authorization: `Bearer ${config.VALHALLA_API_KEY}` },
        });

        const { data } = response;

        const { word } = data;
        const scrambledWord = scrambleWord(word);
        const { partOfSpeech } = data;
        const { definition } = data;
        const { pronunciation } = data;

        const fieldArray: { name: string; value: string }[] = [];
        fieldArray.push({ name: '**Definition:**', value: `>>> *${definition.join('\n')}*` });

        return {
            definition,
            fieldArray,
            originalWord: word,
            partOfSpeech,
            pronunciation,
            scrambledWord,
        };
    } catch (error) {
        log.error('Failed to fetch and scramble word', error);
        throw error;
    }
}

/**
 * Fetches a random word from the Valhalla API.
 * @returns A Promise that resolves to a random word if successful or null if an error occurs.
 * @throws Throws an error if the request fails or if there is an unexpected response status.
 * @example
 * const randomWord = await getRandomWord();
 * console.log(randomWord);
 */
export async function getRandomWord(): Promise<string | null> {
    if (!isValhallaEnabled()) {
        return null;
    }
    const url = `${config.VALHALLA_API_URI}/word`;

    try {
        const response = await axios.get(url, {
            headers: { Authorization: `Bearer ${config.VALHALLA_API_KEY}` },
        });

        if (response.status === 200) {
            const { word } = response.data;
            return word;
        }
        log.error(`Valhalla word API returned ${response.status}`);
        return null;
    } catch (error) {
        log.error('Failed to fetch a random word', error);
        return null;
    }
}
