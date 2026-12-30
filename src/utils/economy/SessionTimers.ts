import { log } from '../Console.js';

const economyViewTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function clearEconomyViewTimer(messageId?: string | null): void {
    if (!messageId) {
        return;
    }

    const existing = economyViewTimers.get(messageId);
    if (existing) {
        clearTimeout(existing);
        economyViewTimers.delete(messageId);
    }
}

export function scheduleEconomyViewTimer(
    messageId: string | null | undefined,
    delayMs: number,
    onElapsed: (isCurrent: () => boolean) => Promise<void> | void
): void {
    if (!messageId) {
        return;
    }

    clearEconomyViewTimer(messageId);

    const timer = setTimeout(async () => {
        try {
            await onElapsed(() => economyViewTimers.get(messageId) === timer);
        } catch (error) {
            // A panel may have been removed before its temporary message expires.
            if (!(error instanceof Error && 'code' in error && error.code === 10_008)) {
                log.error('Failed to refresh economy panel', error);
            }
        } finally {
            if (economyViewTimers.get(messageId) === timer) {
                economyViewTimers.delete(messageId);
            }
        }
    }, delayMs);

    economyViewTimers.set(messageId, timer);
}
