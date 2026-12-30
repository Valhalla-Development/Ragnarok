import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { spawn } from 'bun';
import { CronJob } from 'cron';
import { Collection } from 'discord.js';
import si from 'systeminformation';
import { ClientReady } from '../src/events/ClientReady.js';
import { log } from '../src/utils/Console.js';

afterEach(() => mock.restore());

// Run each entry point in a fresh process. Keep the real loaders, decorators and
// worker configuration, substituting only external connections and worker spawn.
async function start(source: string, settings: Record<string, string> = {}) {
    const child = spawn([process.execPath, '--no-env-file', '-e', source], {
        env: {
            BOT_TOKEN: 'test-token',
            MONGO_URI: 'mongodb://example.invalid/test',
            ...settings,
        },
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 12_000,
    });
    // Drain both streams during cold imports so the child never waits on a full pipe.
    const [code, output, error] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
    ]);
    return { code, output, error };
}

test('Main loads commands and events before the Discord login boundary', async () => {
    const result = await start(`
        import mongoose from 'mongoose';
        import { Client } from 'discord.js';
        mongoose.connect = async () => console.log('database-ready');
        Client.prototype.login = async function () {
            const commands = this.applicationCommandSlashes.map(c => c.name);
            if (commands.includes('help') && commands.includes('ask') && commands.includes('economy')
                && this.applicationCommandUsers.length && this.listenerCount('interactionCreate')) {
                console.log('discord-ready');
            }
        };
        const { client } = await import('./src/Main.ts');
        await client.destroy();
    `);
    expect(result.code).toBe(0);
    expect(result.output).toMatch(/database-ready[\s\S]+discord-ready/);
}, 15_000);

test('database startup failure prevents Discord login', async () => {
    const result = await start(`
        import mongoose from 'mongoose';
        import { Client } from 'discord.js';
        mongoose.connect = async () => { throw new Error('database unavailable'); };
        Client.prototype.login = async () => console.log('unexpected-login');
        await import('./src/Main.ts');
    `);
    expect(result.code).toBe(1);
    expect(result.output).not.toContain('unexpected-login');
    expect(result.error).toContain('Failed to start the bot');
}, 15_000);

test('Cluster starts the worker manager with Main as its entry point', async () => {
    const result = await start(
        `
        import { ClusterManager } from 'discord-hybrid-sharding';
        ClusterManager.prototype.spawn = async function (options) {
            if (this.mode === 'worker' && this.shardsPerClusters === 2 &&
                this.file.endsWith('/Main.ts') && options.timeout === 120000) {
                console.log('manager-ready');
            }
        };
        await import('./src/Cluster.ts');
    `,
        { NODE_ENV: 'production' }
    );
    expect(result.code).toBe(0);
    expect(result.output).toContain('manager-ready');
}, 15_000);

test('only the first shard syncs global commands and diagnostics failures do not stop jobs', async () => {
    const cron = spyOn(CronJob, 'from').mockImplementation(() => undefined);
    const ready = spyOn(log, 'ready').mockImplementation(() => undefined);
    const error = spyOn(log, 'error').mockImplementation(() => undefined);
    spyOn(si, 'cpu').mockRejectedValue(new Error('unavailable'));
    spyOn(si, 'mem').mockRejectedValue(new Error('unavailable'));
    const sync = mock(() => Promise.reject(new Error('Discord unavailable')));
    const client = {
        botGuilds: [],
        channels: { cache: new Collection() },
        guilds: { cache: new Collection() },
        user: { username: 'test', setActivity: mock(() => undefined) },
        eventNames: () => [],
        generateInvite: () => 'test',
        initApplicationCommands: sync,
        cluster: { id: 1 },
        ws: { shards: new Map([[2, {}]]) },
    };
    const handler = new ClientReady();
    await handler.onReady([client]);
    expect(sync).not.toHaveBeenCalled();
    client.ws.shards.set(0, {});
    await handler.onReady([client]);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(cron).toHaveBeenCalledWith(
        expect.objectContaining({ runOnInit: true, start: true, waitForCompletion: true })
    );
});

test('a real worker acknowledges its assigned shards through the manager', async () => {
    const result = await start(`
        import { ClusterManager } from 'discord-hybrid-sharding';
        const manager = new ClusterManager('./tests/ClusterWorker.ts', {
            mode: 'worker', totalClusters: 2, totalShards: 4, respawn: false,
        });
        const worker = manager.createCluster(1, [2, 3], 4);
        try {
            await worker.spawn(8000);
            if (worker.ready) console.log('worker-ready');
        } finally {
            worker.kill();
        }
    `);
    expect(result.code).toBe(0);
    expect(result.output).toContain('worker-ready');
}, 15_000);
