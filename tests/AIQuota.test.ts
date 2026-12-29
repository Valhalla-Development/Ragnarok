import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import AIUser from '../src/mongo/AIUser.js';
import { checkAIAvailability, refundAIQuery, resetAICooldown } from '../src/utils/ai/Users.js';

afterEach(() => mock.restore());

test('the first query at expiry starts a fresh window even with unused queries', async () => {
    const time = Date.now();
    spyOn(Date, 'now').mockReturnValue(time);
    const reserve = spyOn(AIUser.collection, 'findOneAndUpdate').mockResolvedValue({
        Expiration: time,
        QueriesRemaining: 3,
        TotalQueries: 5,
    });

    const result = await checkAIAvailability('123');
    expect(result).toMatchObject({
        ok: true,
        data: { expiration: time + 86_400_000, queriesRemaining: 29, totalQueries: 6 },
    });
    const [, pipeline, options] = reserve.mock.calls[0];
    expect(options.returnDocument).toBe('before');
    expect(pipeline[1].$set._canUseReset.$and).toContainEqual({ $lte: ['$Expiration', time] });
    expect(pipeline[1].$set._canUseNormal.$and).toContainEqual({ $gt: ['$Expiration', time] });
});

test('blacklist and active quota exhaustion take precedence over requests', async () => {
    const reserve = spyOn(AIUser.collection, 'findOneAndUpdate');
    reserve.mockResolvedValueOnce({ Blacklisted: true, QueriesRemaining: 20 });
    expect(await checkAIAvailability('123')).toMatchObject({
        ok: false,
        message: expect.stringContaining('blacklisted'),
    });
    reserve.mockResolvedValueOnce({ Expiration: Date.now() + 3600_000, QueriesRemaining: 0 });
    expect(await checkAIAvailability('123')).toMatchObject({
        ok: false,
        message: expect.stringContaining('limit'),
    });
});

test('a refund credits only the original quota window and preserves other usage', async () => {
    const expiration = Date.now() + 60_000;
    spyOn(AIUser.collection, 'findOneAndUpdate').mockResolvedValue({
        Expiration: expiration,
        QueriesRemaining: 1,
    });
    const reservation = await checkAIAvailability('123');
    if (!reservation.ok) throw new Error('Expected reservation');
    const refund = spyOn(AIUser.collection, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    await refundAIQuery('123', reservation.data);
    const [filter, pipeline] = refund.mock.calls[0];
    expect(filter).toEqual({ TotalQueries: { $gt: 0 }, UserId: '123' });
    const fields = pipeline[0].$set;
    expect(fields.QueriesRemaining.$cond[0].$and).toContainEqual({
        $eq: ['$Expiration', expiration],
    });
    expect(fields.QueriesRemaining.$cond.slice(1)).toEqual([
        { $add: ['$QueriesRemaining', 1] },
        '$QueriesRemaining',
    ]);
    expect(fields.TotalQueries).toEqual({ $subtract: ['$TotalQueries', 1] });
});

test('staff cooldown resets leave live totals and access flags untouched', async () => {
    const update = spyOn(AIUser.collection, 'findOneAndUpdate').mockResolvedValue({
        TotalQueries: 3,
        Whitelisted: true,
    });
    const result = await resetAICooldown('123');
    expect(result).toMatchObject({ totalQueries: 3, whitelisted: true });
    expect(update.mock.calls[0][1].$set).toEqual({ Expiration: 1, QueriesRemaining: 30 });
});
