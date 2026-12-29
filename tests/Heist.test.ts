import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { Rob } from '../src/commands/economy/Rob.js';
import Balance from '../src/mongo/Balance.js';
import { attemptHeist } from '../src/utils/economy/Heist.js';

afterEach(() => mock.restore());

function setup(roll: number) {
    spyOn(Math, 'random').mockReturnValueOnce(roll).mockReturnValue(0);
    const session = { transaction: 'test' };
    const transaction = spyOn(Balance.db, 'transaction').mockImplementation(async (callback) =>
        callback(session)
    );
    const actor = {
        Bank: 500,
        Cash: 100,
        Total: 600,
        Boosts: { AutoDeposit: true },
        StealCool: null,
        save: mock(async () => {}),
    };
    const victim = { Bank: 500, Cash: 200, Total: 700, save: mock(async () => {}) };
    const readActor = spyOn(Balance, 'findOneAndUpdate').mockResolvedValue(actor);
    const readVictim = spyOn(Balance, 'findOne').mockResolvedValue(victim);
    const interaction = {
        user: { id: 'actor' },
        guild: { id: 'guild' },
        deferred: true,
        deferReply: mock(async () => {}),
        editReply: mock(async () => {}),
    };
    const target = { id: 'target', bot: false };
    return { session, transaction, actor, victim, readActor, readVictim, interaction, target };
}

test('/rob processes a win using the same session for both reads, both saves and the cooldown', async () => {
    const { session, actor, victim, readActor, readVictim, interaction, target } = setup(0.5);
    const before = Date.now();
    await new Rob().rob({ id: target.id, user: target }, interaction);
    expect(readActor.mock.calls[0][2].session).toBe(session);
    expect(readVictim.mock.calls[0]).toEqual([{ IdJoined: 'target-guild' }, null, { session }]);
    expect(actor.save).toHaveBeenCalledWith({ session });
    expect(victim.save).toHaveBeenCalledWith({ session });
    expect(actor).toMatchObject({ Bank: 570, Cash: 100, Total: 670 });
    expect(victim).toMatchObject({ Bank: 500, Cash: 130, Total: 630 });
    expect(actor.StealCool).toBeGreaterThanOrEqual(before + 120_000);
    expect(JSON.stringify(interaction.editReply.mock.calls[0])).toContain('Auto-deposited');
});

test('failed heists pay the victim and lock out the next attempt', async () => {
    const { actor, victim, interaction, target } = setup(0.9);
    const before = Date.now();
    expect(await attemptHeist(interaction, target)).toMatchObject({
        ok: true,
        won: false,
        amount: 25,
    });
    expect(actor).toMatchObject({ Bank: 475, Cash: 100, Total: 575 });
    expect(victim).toMatchObject({ Bank: 525, Cash: 200, Total: 725 });
    expect(actor.StealCool).toBeGreaterThanOrEqual(before + 240_000);
    expect(await attemptHeist(interaction, target)).toMatchObject({ ok: false });
    expect(actor.save).toHaveBeenCalledTimes(1);
});

test('a failed second write rejects the transaction before the command reports success', async () => {
    const { victim, target, interaction, transaction } = setup(0.3);
    victim.save.mockRejectedValueOnce(new Error('write failed'));
    await expect(new Rob().rob({ id: target.id, user: target }, interaction)).rejects.toThrow(
        'write failed'
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(interaction.editReply).not.toHaveBeenCalled();
});
