import Balance from '../../mongo/Balance.js';

/** Accept plain whole numbers or correctly grouped thousands in modal fields. */
export function parseCoinAmount(input: string): number | undefined {
    const value = input.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) {
        return;
    }
    const amount = Number(value.replaceAll(',', ''));
    return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
}

class TransferUnavailableError extends Error {}

/** Transfer bank funds together so a failed credit cannot leave a partial debit. */
export async function transferBankFunds(
    senderId: string,
    recipientId: string,
    amount: number
): Promise<boolean> {
    if (senderId === recipientId || !Number.isSafeInteger(amount) || amount <= 0) {
        return false;
    }

    try {
        await Balance.db.transaction(async (session) => {
            const debit = await Balance.updateOne(
                { Bank: { $gte: amount }, IdJoined: senderId },
                { $inc: { Bank: -amount, Total: -amount } },
                { session }
            );
            if (debit.matchedCount !== 1) {
                throw new TransferUnavailableError();
            }

            const credit = await Balance.updateOne(
                { IdJoined: recipientId },
                { $inc: { Bank: amount, Total: amount } },
                { session }
            );
            if (credit.matchedCount !== 1) {
                throw new TransferUnavailableError();
            }
        });
        return true;
    } catch (error) {
        if (error instanceof TransferUnavailableError) {
            return false;
        }
        throw error;
    }
}
