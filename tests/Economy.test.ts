import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import Balance from '../src/mongo/Balance.js';

// Load the command with test configuration. No Discord client or Mongo connection is started.
import './Environment.js';
const { EconomyCommand } = await import('../src/commands/economy/Economy.js');

afterEach(() => mock.restore());

const user = { id: '123', displayName: 'Tester' };
const guild = { id: '456' };

function interaction(messageId: string, customId: string, id = 'round1') {
    return {
        id,
        user,
        guild,
        customId,
        message: { id: messageId },
        isButton: () => true,
        isModalSubmit: () => false,
        deferUpdate: mock(async () => {}),
        showModal: mock(async () => {}),
        reply: mock(async () => {}),
        editReply: mock(async () => {}),
        update: mock(async () => {}),
    };
}

async function openPanel(command: InstanceType<typeof EconomyCommand>, messageId: string) {
    const profile = new Balance({
        IdJoined: '123-456',
        Total: 500,
        Cash: 0,
        Bank: 500,
        UserId: '123',
    });
    spyOn(Balance, 'findOneAndUpdate').mockResolvedValue(profile);
    spyOn(Balance, 'find').mockReturnValue({ sort: async () => [profile] });
    const slash = {
        user,
        guild,
        isButton: () => false,
        deferReply: mock(async () => {}),
        editReply: mock(async () => ({ id: messageId })),
    };
    await command.economy(slash);
    expect(slash.deferReply).toHaveBeenCalledTimes(1);
    return slash.editReply.mock.calls[0][0].components[0].toJSON();
}

async function wager(
    command: InstanceType<typeof EconomyCommand>,
    messageId: string,
    input: string,
    id = 'round1'
) {
    const launch = interaction(messageId, 'economy_coinflip_123', id);
    await command.buttonInteraction(launch);
    expect(launch.showModal).toHaveBeenCalledTimes(1);
    const modal = launch.showModal.mock.calls[0][0].toJSON();
    const submit = {
        ...interaction(messageId, modal.custom_id),
        fields: { getTextInputValue: () => input },
        isFromMessage: () => true,
        isModalSubmit: () => true,
    };
    await command.modalSubmit(submit);
    return submit;
}

test('Coin Flip opens a modal and settles one wager for simultaneous choices', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    const submit = await wager(command, 'a', '100');
    const prompt = submit.update.mock.calls[0][0].components[0].toJSON();
    const choices = prompt.components.at(-1).components;
    const first = interaction('a', choices[0].custom_id);
    const second = interaction('a', choices[1].custom_id);
    spyOn(Math, 'random').mockReturnValue(0.1);
    const settle = spyOn(Balance, 'findOneAndUpdate').mockClear().mockResolvedValue({ Bank: 600 });
    await Promise.all([command.buttonInteraction(first), command.buttonInteraction(second)]);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle.mock.calls[0]).toEqual([
        { Bank: { $gte: 100 }, IdJoined: '123-456' },
        { $inc: { Bank: 100, Total: 100 } },
        { projection: { Bank: 1 }, returnDocument: 'after' },
    ]);
    expect(first.editReply).toHaveBeenCalledTimes(1);
    expect(second.reply).toHaveBeenCalledTimes(1);
});

test('each panel owns its wager and rejects the wrong player and expired rounds', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    await openPanel(command, 'b');
    await wager(command, 'a', '100');
    await wager(command, 'b', '20', 'round2');
    const settle = spyOn(Balance, 'findOneAndUpdate').mockClear().mockResolvedValue(null);
    const buttonId = 'economy_coinflip_heads_round1_123';
    for (const invalid of [
        interaction('b', buttonId),
        interaction('removed', buttonId),
        { ...interaction('a', buttonId), user: { id: '999' } },
    ]) {
        await command.buttonInteraction(invalid);
        expect(invalid.reply).toHaveBeenCalledTimes(1);
    }
    expect(settle).not.toHaveBeenCalled();
    const valid = interaction('a', buttonId);
    await command.buttonInteraction(valid);
    expect(settle.mock.calls[0][0].Bank).toEqual({ $gte: 100 });
    expect(JSON.stringify(valid.editReply.mock.calls[0])).toContain('Cancelled');
});

test('invalid wagers never reach the database or enable choices', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    const settle = spyOn(Balance, 'findOneAndUpdate').mockClear();
    for (const input of ['-100', '0', '0.5', '1e3', 'Infinity', '12,3', '9007199254740992']) {
        const submit = await wager(command, 'a', input);
        expect(submit.reply).toHaveBeenCalledTimes(1);
        expect(submit.update).not.toHaveBeenCalled();
    }
    expect(settle).not.toHaveBeenCalled();
});
