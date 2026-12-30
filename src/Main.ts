import { dirname, importx } from '@discordx/importer';
import { Events, IntentsBitField, Partials } from 'discord.js';
import { ClusterClient, getInfo } from 'discord-hybrid-sharding';
import { Client } from 'discordx';
import { config } from './config/Config.js';
import { log } from './utils/Console.js';
import { handleError, loadMongoEvents } from './utils/Util.js';

/**
 * Extends the Discord.js Client to include cluster functionality
 * This allows each shard to communicate with the cluster manager
 */
interface RagnarokClient extends Client {
    cluster?: ClusterClient<Client>;
}

/**
 * The Discord.js client instance with conditional sharding support.
 *
 * Development Mode:
 * - Single process, no sharding
 * - Direct client without cluster functionality
 *
 * Production Mode:
 * - Sharding Configuration:
 * - shards: Uses getInfo().SHARD_LIST to get the list of shards this instance should handle
 * - shardCount: Uses getInfo().TOTAL_SHARDS to know the total number of shards
 * - Each instance of the bot (cluster) will handle a subset of the total shards
 */
// A malformed worker must not fall back to starting an unsharded second bot.
const clusterInfo = process.env.CLUSTER_MANAGER_MODE ? getInfo() : undefined;

const clientConfig = {
    botGuilds: config.GUILDS,
    intents: [
        IntentsBitField.Flags.Guilds,
        IntentsBitField.Flags.GuildMessages,
        IntentsBitField.Flags.MessageContent,
        IntentsBitField.Flags.GuildMembers,
        IntentsBitField.Flags.GuildBans,
        IntentsBitField.Flags.GuildEmojisAndStickers,
        IntentsBitField.Flags.GuildIntegrations,
        IntentsBitField.Flags.GuildWebhooks,
        // TEMP: Presence intent disabled until re-verified in Discord portal.
        // IntentsBitField.Flags.GuildPresences,
        IntentsBitField.Flags.GuildMessageReactions,
        IntentsBitField.Flags.DirectMessages,
        IntentsBitField.Flags.DirectMessageReactions,
        IntentsBitField.Flags.GuildInvites,
    ],
    partials: [
        Partials.User,
        Partials.Channel,
        Partials.GuildMember,
        Partials.Message,
        Partials.Reaction,
    ],
    silent: true,
    ...(clusterInfo
        ? {
              shardCount: clusterInfo.TOTAL_SHARDS,
              shards: clusterInfo.SHARD_LIST,
          }
        : {}),
};

export const client = new Client(clientConfig) as RagnarokClient;

/**
 * Handles unhandled rejections by logging the error and sending an embed to a designated logging channel, if enabled.
 * @param error - The error that was not handled.
 * @returns void
 */
process.on('unhandledRejection', async (error) => {
    await handleError(client, error);
});

/**
 * Handles uncaught exception by logging the error and sending an embed to a designated logging channel, if enabled.
 * @param error - The error that was not handled.
 * @returns void
 */
process.on('uncaughtException', async (error) => {
    await handleError(client, error);
});

/**
 * Event handler for client errors
 * @param error - The error that occurred
 * @returns Promise that resolves when error is handled
 */
client.on('error', async (error: unknown) => {
    await handleError(client, error);
});

/**
 * Runs the bot by loading the required components and logging in the client.
 * @async
 * @returns A Promise that resolves with void when the bot is started.
 * @throws An Error if any required environment variables are missing or invalid.
 */
async function run() {
    try {
        await loadMongoEvents();
        await importx(`${dirname(import.meta.url)}/{events,commands,context}/**/*.{ts,js}`);
        if (clusterInfo) {
            client.cluster = new ClusterClient(client);
            // The manager waits for this signal before spawning the next worker.
            client.once(Events.ClientReady, () => client.cluster?.triggerReady());
        }
        await client.login(config.BOT_TOKEN);
    } catch (error) {
        log.error('Failed to start the bot', error);
        await client.destroy().catch(() => log.warn('Discord cleanup failed during startup'));
        process.exit(1);
    }
}

await run();
