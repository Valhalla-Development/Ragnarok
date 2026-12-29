import { log } from '../Console.js';
import {
    aiLogDone,
    aiLogStart,
    appendAIHistory,
    getClient,
    isAIEnabled,
    loadAIHistory,
    normalizeResponseContent,
    splitMessages,
} from './Client.js';
import { recordAIGlobalUsage } from './GlobalStats.js';
import { friendly, personas } from './personas/Index.js';
import { buildFinalSystemPrompt } from './Security.js';
import type { AIRunResult } from './Types.js';
import { checkAIAvailability, refundAIQuery } from './Users.js';

export async function runAIChat(params: {
    userId: string;
    groupId: string;
    prompt: string;
    displayName?: string;
    personaId?: string;
    privateReply?: boolean;
    botName: string;
}): Promise<AIRunResult> {
    if (!isAIEnabled()) {
        return {
            message: 'AI is unavailable. Please contact the bot owner.',
            ok: false,
        };
    }

    const stripped = params.prompt.trim();
    if (stripped.length < 2) {
        return { message: 'Please enter a query with at least 2 characters.', ok: false };
    }

    const availability = await checkAIAvailability(params.userId).catch(() => {
        log.error('Could not check AI query limits.');
        return {
            message: 'I could not check your AI quota. Please try again.',
            ok: false as const,
        };
    });
    if (!availability.ok) {
        return availability;
    }

    let completed = false;
    try {
        const persona =
            personas[availability.data.personaId ?? params.personaId ?? 'friendly'] ?? friendly;
        const history = params.privateReply
            ? null
            : await loadAIHistory(params.groupId, params.userId);
        // Guild nicknames and display names are user-controlled. Keep them in the user turn.
        const names = JSON.stringify({
            assistant: params.botName,
            user: params.displayName?.trim(),
        });
        const client = getClient();
        const start = Date.now();
        aiLogStart(params.userId, stripped.length);
        const result = await client.chat({
            customMessages: [
                ...(history?.messages ?? []),
                { content: `Discord display names: ${names}\n\n${stripped}`, role: 'user' },
            ],
            systemPrompt: buildFinalSystemPrompt(persona.system),
            temperature: persona.temperature,
            topP: persona.top_p,
        });

        const content = normalizeResponseContent(result.content);
        if (!content.length) {
            return { message: 'The model returned an empty response. Try again.', ok: false };
        }

        completed = true;
        aiLogDone(result, Date.now() - start);
        await Promise.all([
            history &&
                appendAIHistory(history.id, stripped, content).catch(() => {
                    log.warn('Could not save AI conversation history.');
                }),
            recordAIGlobalUsage({ cost: result.cost ?? 0, queries: 1 }).catch(() => {
                log.warn('Could not record AI usage statistics.');
            }),
        ]);
        return { chunks: splitMessages(content, 1900), ok: true };
    } catch {
        log.error('OpenRouter chat failed.');
        return {
            message: 'I could not get an AI response. Please try again.',
            ok: false,
        };
    } finally {
        if (!completed) {
            await refundAIQuery(params.userId, availability.data).catch(() => {
                log.error('Could not refund the failed AI query.');
            });
        }
    }
}
