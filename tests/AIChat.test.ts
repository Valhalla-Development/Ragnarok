import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { MessageFlags } from 'discord.js';
import { Types } from 'mongoose';
import { OpenRouterClient } from 'openrouter-kit';
import { Ask } from '../src/commands/miscellaneous/Ask.js';
import { MessageCreate } from '../src/events/MessageCreate.js';
import AIConfig from '../src/mongo/AIConfig.js';
import AIGlobalStats from '../src/mongo/AIGlobalStats.js';
import AIHistory from '../src/mongo/AIHistory.js';
import AIUser from '../src/mongo/AIUser.js';
import Honeypot from '../src/mongo/Honeypot.js';
import * as ai from '../src/utils/ai/Client.js';
import { log } from '../src/utils/Console.js';

afterEach(() => mock.restore());

const bot = { user: { displayName: 'Bot', id: '8' } };
const author = { displayName: 'Member', id: '1' };
const guild = { id: '2', members: { me: bot.user }, channels: { cache: new Map() } };

function slash() {
    return {
        channel: { isThread: () => true },
        channelId: '3',
        deferReply: mock(),
        deleteReply: mock(),
        editReply: mock(),
        followUp: mock(),
        guild,
        guildId: guild.id,
        user: author,
    };
}

// Exercise the SDK's real request builder with a local Axios adapter, never the network.
function setup(answer: string | null = 'Hello') {
    const requests: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    const client = new OpenRouterClient({
        apiKey: 'test',
        axiosConfig: {
            adapter: async (config) => {
                requests.push(JSON.parse(config.data));
                return {
                    config,
                    data: {
                        choices: [
                            {
                                finish_reason: 'stop',
                                message: { role: 'assistant', content: answer },
                            },
                        ],
                        model: 'example',
                    },
                    headers: {},
                    status: 200,
                    statusText: 'OK',
                };
            },
        },
        enableCostTracking: false,
        model: 'example',
    });
    spyOn(ai, 'isAIEnabled').mockReturnValue(true);
    spyOn(ai, 'getClient').mockReturnValue(client);
    const settings = spyOn(AIConfig.collection, 'findOne').mockResolvedValue(null);
    const reserve = spyOn(AIUser.collection, 'findOneAndUpdate').mockResolvedValue(null);
    const refund = spyOn(AIUser.collection, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    const stats = spyOn(AIGlobalStats.collection, 'findOneAndUpdate').mockResolvedValue(null);
    const id = new Types.ObjectId();
    const load = spyOn(AIHistory.collection, 'findOneAndUpdate').mockResolvedValue({
        _id: id,
        Entries: [],
    });
    const save = spyOn(AIHistory.collection, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    return { client, id, requests, settings, load, save, reserve, refund, stats };
}

test('private /ask skips history and keeps every page ephemeral', async () => {
    const { requests, settings, load, save, reserve, stats } = setup('a'.repeat(4100));
    const interaction = slash();
    await new Ask().ask('Sample question', true, interaction, bot);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(interaction.editReply.mock.calls[0][0].content).toEndWith('`1`/`3`');
    expect(interaction.followUp).toHaveBeenCalledTimes(2);
    for (const [index, [page]] of interaction.followUp.mock.calls.entries()) {
        expect(page.flags).toBe(MessageFlags.Ephemeral);
        expect(page.content).toEndWith(`\`${index + 2}\`/\`3\``);
        expect(page.allowedMentions).toEqual({ parse: [] });
    }
    expect(settings).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(stats).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(requests[0].messages.map(({ role }) => role)).toEqual(['system', 'user']);
});

test('public thread /ask reuses bounded history and appends without recreating deleted history', async () => {
    const { id, requests, load, save, reserve } = setup();
    const entries = Array.from({ length: 32 }, (_, index) => ({
        message: { role: 'user', content: `Message ${index}` },
    }));
    entries.push({ message: { role: 'system', content: 'stale instructions' } });
    load.mockResolvedValue({ _id: id, Entries: entries });
    reserve.mockResolvedValue({ PersonaId: 'codeExpert' });
    const interaction = slash();
    await new Ask().ask('Can you help?', undefined, interaction, bot);
    expect(load.mock.calls[0][0]).toEqual({ Key: 'group:guild_2_thread_3_user:1' });
    const messages = requests[0].messages;
    expect(messages).toHaveLength(31);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).not.toContain(author.displayName);
    expect(messages[0].content).toContain('experienced software engineer');
    expect(messages[1].content).toBe('Message 3');
    expect(messages.at(-1).content).toContain('Can you help?');
    expect(messages.filter((m) => m.role === 'system')).toHaveLength(1);
    expect(save.mock.calls[0][0]).toEqual({ _id: id });
    expect(save.mock.calls[0][1].$push.Entries).toEqual({
        $each: [
            { message: { role: 'user', content: 'Can you help?' } },
            { message: { role: 'assistant', content: 'Hello' } },
        ],
        $slice: -30,
    });
    expect(save.mock.calls[0][2].upsert).toBeFalsy();
});

test('disabled channels reject before quota or model calls and keep the notice private', async () => {
    const { requests, settings, reserve } = setup();
    settings.mockResolvedValue({ AllowedChannelIds: ['4'] });
    const interaction = slash();
    await new Ask().ask('Hello', false, interaction, bot);
    expect(requests).toHaveLength(0);
    expect(reserve).not.toHaveBeenCalled();
    expect(interaction.deleteReply).toHaveBeenCalledTimes(1);
    const payload = interaction.followUp.mock.calls[0][0];
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
    expect(payload.content).not.toContain('<#4>');
});

test('a private /ask denial updates only the ephemeral original', async () => {
    const { requests, settings, reserve } = setup();
    settings.mockResolvedValue({ Enabled: false });
    const interaction = { ...slash(), ephemeral: true };
    await new Ask().ask('Hello', true, interaction, bot);
    expect(requests).toHaveLength(0);
    expect(reserve).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
    expect(interaction.followUp).not.toHaveBeenCalled();
    expect(interaction.deleteReply).not.toHaveBeenCalled();
});

test('empty and failed completions refund quota and leave conversation history alone', async () => {
    const { refund, save, stats, client } = setup(null);
    spyOn(log, 'error').mockImplementation(() => {});
    await new Ask().ask('Hello', false, slash(), bot);
    spyOn(client, 'chat').mockRejectedValue(new Error('offline'));
    await new Ask().ask('Hello', false, slash(), bot);
    expect(refund).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
    expect(stats).not.toHaveBeenCalled();
});

test('usage and history write failures still deliver a successful completion', async () => {
    const { refund, stats, save } = setup();
    spyOn(log, 'warn').mockImplementation(() => {});
    stats.mockRejectedValue(new Error('offline'));
    save.mockRejectedValue(new Error('offline'));
    const interaction = slash();
    await new Ask().ask('Hello', false, interaction, bot);
    expect(interaction.editReply).toHaveBeenCalledWith({
        allowedMentions: { parse: [] },
        content: 'Hello',
    });
    expect(refund).not.toHaveBeenCalled();
});

function message(content: string, repliedUser?: typeof author) {
    spyOn(Honeypot, 'findOne').mockResolvedValue(null);
    return {
        author,
        channel: {
            id: '3',
            isThread: () => true,
            messages: { fetch: mock() },
            send: mock(),
            sendTyping: mock(async () => {}),
        },
        channelId: '3',
        content,
        guild,
        guildId: guild.id,
        mentions: { repliedUser },
        reference: repliedUser ? { messageId: '10' } : null,
        reply: mock(),
    };
}

test('ordinary replies avoid both configuration reads and Discord fetches', async () => {
    const { settings, requests } = setup();
    const post = message('Hello', author);
    await new MessageCreate().onMessage([post], bot);
    expect(post.channel.messages.fetch).not.toHaveBeenCalled();
    expect(settings).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
});

test('replies to the bot share the /ask thread key even when typing fails', async () => {
    const { load } = setup();
    const post = message('Tell me more', bot.user);
    post.channel.sendTyping.mockRejectedValue(new Error('typing failed'));
    await new MessageCreate().onMessage([post], bot);
    expect(post.channel.messages.fetch).not.toHaveBeenCalled();
    expect(load.mock.calls[0][0]).toEqual({ Key: 'group:guild_2_thread_3_user:1' });
    expect(post.reply).toHaveBeenCalledWith({
        allowedMentions: { parse: [], repliedUser: false },
        content: 'Hello',
    });
});

test('a bot mention on a self-reply keeps both the question and the quoted text', async () => {
    const { requests } = setup();
    const post = message('<@8> Explain this', author);
    post.channel.messages.fetch.mockResolvedValue({ id: '10', author, content: 'Earlier text' });
    await new MessageCreate().onMessage([post], bot);
    const question = requests[0].messages.at(-1).content;
    expect(question).toContain('Explain this');
    expect(question).toContain('Earlier text');
    expect(post.channel.send.mock.calls[0][0].allowedMentions.repliedUser).toBe(false);
});
