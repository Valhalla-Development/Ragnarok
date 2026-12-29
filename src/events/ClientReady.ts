import { CronJob } from 'cron';
import { Events, OAuth2Scopes, PermissionsBitField, version } from 'discord.js';
import { type Client, Discord, Once } from 'discordx';
import si from 'systeminformation';
import { version as botVersion } from '../../package.json' with { type: 'json' };
import { runBirthdayAnnouncements } from '../utils/Birthday.js';
import { log } from '../utils/Console.js';
import { updateStatus } from '../utils/Util.js';

/**
 * Discord.js ClientReady event handler.
 */
@Discord()
export class ClientReady {
    /**
     * Executes when the ClientReady event is emitted.
     * @param client - The Discord client.
     * @returns void
     */
    @Once({ event: Events.ClientReady })
    async onReady([client]: [Client]) {
        if (!client.user) {
            return;
        }

        // Start local jobs independently of registration and platform diagnostics.
        CronJob.from({
            cronTime: '0 */5 * * * *',
            onTick: async () => {
                try {
                    await runBirthdayAnnouncements(client);
                } catch (error) {
                    log.error('Birthday cron job failed', error);
                }
            },
            runOnInit: true,
            start: true,
            waitForCompletion: true,
        });
        updateStatus(client);

        // Guild-specific commands are registered by their owning workers.
        // Global commands only need one writer across the cluster.
        if (
            client.botGuilds.length ||
            client.ws.shards.has(0) ||
            !('cluster' in client && client.cluster)
        ) {
            try {
                await client.initApplicationCommands();
            } catch (error) {
                log.error('Application command registration failed', error);
            }
        }

        const [memory, cpu] = await Promise.all([
            si.mem().catch(() => null),
            si.cpu().catch(() => null),
        ]);
        const totalMemory = memory ? Math.floor(memory.total / 1024 / 1024) : 0;
        const realMemUsed = memory ? Math.floor((memory.used - memory.buffcache) / 1024 / 1024) : 0;
        const inviteUrl = client.generateInvite({
            permissions: [
                PermissionsBitField.Flags.ManageChannels,
                PermissionsBitField.Flags.AddReactions,
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.ManageMessages,
                PermissionsBitField.Flags.EmbedLinks,
                PermissionsBitField.Flags.AttachFiles,
                PermissionsBitField.Flags.ReadMessageHistory,
                PermissionsBitField.Flags.MentionEveryone,
                PermissionsBitField.Flags.UseExternalEmojis,
                PermissionsBitField.Flags.ChangeNickname,
                PermissionsBitField.Flags.ManageWebhooks,
                PermissionsBitField.Flags.UseApplicationCommands,
                PermissionsBitField.Flags.ManageThreads,
                PermissionsBitField.Flags.CreatePublicThreads,
                PermissionsBitField.Flags.CreatePrivateThreads,
                PermissionsBitField.Flags.UseExternalStickers,
                PermissionsBitField.Flags.SendMessagesInThreads,
            ],
            scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
        });

        const heapMb = Math.floor(process.memoryUsage().heapUsed / 1024 / 1024);
        const shardIds = [...client.ws.shards.keys()];
        const clustered =
            'cluster' in client && client.cluster
                ? `Cluster ${(client.cluster as { id: number }).id}`
                : 'single process';
        const memPctLabel =
            totalMemory > 0 ? `  (${((realMemUsed / totalMemory) * 100).toFixed(1)}%)` : '';

        log.ready({
            boot: `${process.uptime().toFixed(2)}s`,
            channels: client.channels.cache.size,
            cluster: clustered,
            commands: client.application?.commands.cache.size ?? 0,
            cpu: cpu ? `${cpu.vendor} ${cpu.brand}` : 'Unavailable',
            discord: `v${version}`,
            events: client.eventNames().length,
            guilds: client.guilds.cache.size,
            heap: `${heapMb.toLocaleString('en')} MB`,
            invite: inviteUrl,
            memory: memory
                ? `${realMemUsed.toLocaleString('en')} / ${totalMemory.toLocaleString('en')} MB${memPctLabel}`
                : 'Unavailable',
            name: client.user.username,
            pid: String(process.pid),
            runtime: process.versions.bun
                ? `Bun ${process.versions.bun} · ${process.platform} ${process.arch}`
                : `${process.version} · ${process.platform} ${process.arch}`,
            shards: shardIds.length > 0 ? `${shardIds.length}  ·  ${shardIds.join(', ')}` : '1',
            users: client.guilds.cache.reduce((acc, guild) => acc + guild.memberCount, 0),
            version: `v${botVersion}`,
        });
    }
}
