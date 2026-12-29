import type { Types } from 'mongoose';
import { type ChatCompletionResult, type Message, OpenRouterClient } from 'openrouter-kit';
import { config, durationToMs } from '../../config/Config.js';
import AIHistory from '../../mongo/AIHistory.js';
import { log } from '../Console.js';

export { splitMessages } from './Messages.js';

const MAX_HISTORY_ENTRIES = 30;

// Match keys written by OpenRouter Kit. Pass only explicit messages to the SDK so its
// per-process cache cannot grow beyond our limit or outlive a reset on another shard.
export async function loadAIHistory(groupId: string, userId: string) {
    const safeGroup = groupId.replace(/[:/\\?#%]/g, '_');
    const key = `group:${safeGroup}_user:${userId}`;
    const doc = await AIHistory.findOneAndUpdate(
        { Key: key },
        { $setOnInsert: { Key: key } },
        { lean: true, returnDocument: 'after', upsert: true }
    ).exec();
    if (!doc) {
        throw new Error('Could not open AI history.');
    }
    // Only replay text from the conversation. Each call supplies fresh system instructions.
    const messages: Message[] = [];
    for (const entry of (doc.Entries ?? []).slice(-MAX_HISTORY_ENTRIES)) {
        const message = entry?.message;
        if (
            (message?.role === 'user' || message?.role === 'assistant') &&
            typeof message.content === 'string'
        ) {
            messages.push({ content: message.content, role: message.role });
        }
    }
    return { id: doc._id, messages };
}

export async function appendAIHistory(id: Types.ObjectId, prompt: string, response: string) {
    // A reset deletes the original document. Never recreate it when an older request finishes.
    await AIHistory.updateOne(
        { _id: id },
        {
            $push: {
                Entries: {
                    $each: [
                        { message: { content: prompt, role: 'user' } },
                        { message: { content: response, role: 'assistant' } },
                    ],
                    $slice: -MAX_HISTORY_ENTRIES,
                },
            },
            $set: { UpdatedAt: Date.now() },
        }
    ).exec();
}

let aiClient: OpenRouterClient | null = null;

export function aiLogStart(userId: string, promptLength: number): void {
    if (!config.ENABLE_LOGGING) {
        return;
    }

    log.info(`[AI] OpenRouter query user:${userId} characters:${promptLength}`);
}

export function aiLogDone(result: ChatCompletionResult, durationMs: number): void {
    if (!config.ENABLE_LOGGING) {
        return;
    }

    const totalTokens = result.usage?.total_tokens;
    const { cost } = result;
    const costStr = typeof cost === 'number' ? ` cost $${cost.toFixed(6)}` : '';
    log.ok(
        `[AI] Complete (${durationMs}ms) model ${result.model} tokens ${String(totalTokens)}${costStr}`
    );
}

export function getResetTimeMs(): number {
    return durationToMs(config.AI_QUERIES_RESET_TIME);
}

export function isAIEnabled(): boolean {
    return config.OPENROUTER_API_KEY.trim().length > 0;
}

export function getClient(): OpenRouterClient {
    if (aiClient) {
        return aiClient;
    }

    aiClient = new OpenRouterClient({
        apiKey: config.OPENROUTER_API_KEY,
        // Keep library internals quiet; we print concise custom logs.
        debug: false,
        enableCostTracking: true,
        model: config.OPENROUTER_MODEL,
    });

    return aiClient;
}

export function normalizeResponseContent(content: unknown): string {
    if (content == null) {
        return '';
    }
    if (typeof content === 'string') {
        return content.trim();
    }

    try {
        return JSON.stringify(content, null, 2) ?? '';
    } catch {
        return String(content);
    }
}

export function isAIAdmin(userId: string): boolean {
    return config.AI_ADMIN_USER_IDS.includes(userId);
}

export function isAIStaff(roleIds: string[] | undefined, userId: string): boolean {
    if (isAIAdmin(userId)) {
        return true;
    }
    if (!roleIds?.length) {
        return false;
    }
    return roleIds.some((id) => config.AI_STAFF_ROLE_IDS.includes(id));
}
