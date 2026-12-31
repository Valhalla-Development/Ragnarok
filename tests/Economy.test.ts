import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { ComponentType, SeparatorSpacingSize } from 'discord.js';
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
    spyOn(Balance, 'countDocuments').mockResolvedValue(0);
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

test('withdrawals reject invalid input and debit only an available balance', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    const update = spyOn(Balance, 'updateOne').mockResolvedValue({ matchedCount: 0 });
    const modal = (input: string) => ({
        ...interaction('a', 'economy_withdraw_modal_123'),
        isFromMessage: () => true,
        fields: { getTextInputValue: () => input },
    });
    await command.withdrawModal(modal('-100'));
    expect(update).not.toHaveBeenCalled();
    const submit = modal('1,250');
    await command.withdrawModal(submit);
    expect(update.mock.calls[0]).toEqual([
        { Bank: { $gte: 1250 }, IdJoined: '123-456' },
        [
            {
                $set: {
                    Bank: { $subtract: ['$Bank', 1250] },
                    Cash: { $add: [{ $ifNull: ['$Cash', 0] }, 1250] },
                },
            },
        ],
        { updatePipeline: true },
    ]);
    expect(JSON.stringify(submit.editReply.mock.calls[0])).toContain('insufficient funds');
});

test('deposit moves the current wallet to the bank and reports the pre-update amount', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    const write = spyOn(Balance, 'findOneAndUpdate')
        .mockClear()
        .mockResolvedValueOnce({ Cash: 32 });
    const deposit = interaction('a', 'economy_deposit_123');
    await command.buttonInteraction(deposit);
    expect(write.mock.calls[0]).toEqual([
        { Cash: { $gt: 0 }, IdJoined: '123-456' },
        [{ $set: { Bank: { $add: [{ $ifNull: ['$Bank', 0] }, '$Cash'] }, Cash: 0 } }],
        { projection: { Cash: 1 }, returnDocument: 'before', updatePipeline: true },
    ]);
    expect(JSON.stringify(deposit.editReply.mock.calls[0])).toContain('32');
});

test('concurrent claims match only due timers, with one receipt for the winning write', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    const future = Date.now() + 100_000;
    const profile = new Balance({
        IdJoined: '123-456',
        Daily: future,
        Weekly: future,
        Monthly: future,
    });
    spyOn(Balance, 'findOneAndUpdate').mockResolvedValue(profile);
    spyOn(Math, 'random').mockReturnValue(0);
    const update = spyOn(Balance, 'updateOne')
        .mockResolvedValueOnce({ matchedCount: 1 })
        .mockResolvedValueOnce({ matchedCount: 0 });
    const first = interaction('a', 'economy_claim_123');
    const second = interaction('a', 'economy_claim_123');
    await Promise.all([command.buttonInteraction(first), command.buttonInteraction(second)]);
    expect(update.mock.calls[0]).toEqual([
        { IdJoined: '123-456', ClaimNewUser: null, Hourly: null },
        { $inc: { Bank: 200, Total: 200 }, $set: { ClaimNewUser: 0, Hourly: expect.any(Number) } },
    ]);
    expect(JSON.stringify(first.editReply.mock.calls[0])).toContain('Hourly +200');
    expect(JSON.stringify(second.editReply.mock.calls[0])).toContain('already claimed');
});

test('slash withdrawals enforce whole coins and share the menu debit', async () => {
    const { Withdraw } = await import('../src/commands/economy/Withdraw.js');
    const command = new Withdraw();
    const slash = {
        ...interaction('a', 'withdraw'),
        deferred: true,
        deferReply: mock(async () => {}),
    };
    const read = spyOn(Balance, 'findOneAndUpdate').mockResolvedValue({ IdJoined: '123-456' });
    const write = spyOn(Balance, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    await command.withdraw(10.1, slash);
    expect(read).not.toHaveBeenCalled();
    await command.withdraw(10, slash);
    expect(write.mock.calls[0][0]).toEqual({ Bank: { $gte: 10 }, IdJoined: '123-456' });
    expect(JSON.stringify(slash.editReply.mock.calls[1])).toContain('withdrawn');
});

test('give rejects bots, nonmembers, and fractional coins before opening accounts', async () => {
    const { Give } = await import('../src/commands/economy/Give.js');
    const command = new Give();
    const slash = interaction('a', 'give');
    const read = spyOn(Balance, 'findOneAndUpdate');
    await command.give({ id: '555', user: { bot: true } }, 50, slash);
    await command.give({ id: '555', bot: false }, 50, slash);
    await command.give({ id: '555', user: { bot: false } }, 50.5, slash);
    expect(read).not.toHaveBeenCalled();
    expect(slash.reply).toHaveBeenCalledTimes(3);
});

test('refresh shows new harvest times, the correct cooler count and a stable tie-broken rank', async () => {
    const command = new EconomyCommand();
    const home = await openPanel(command, 'a');
    const refresh = home.components.at(-1).components.find((button) => button.label === 'Refresh');
    const count = spyOn(Balance, 'countDocuments').mockClear().mockResolvedValue(2);
    const profile = new Balance({
        UserId: user.id,
        Total: 900,
        Boosts: { FishBag: 80, FarmPlot: 25 },
        Items: { FishingRod: true, FarmingTools: true, SwordFish: 3, PufferFish: 2 },
        FarmPlot: [{ CropType: 'corn', CropStatus: 'planting', CropGrowTime: Date.now() + 10_000 }],
    });
    spyOn(Balance, 'findOneAndUpdate').mockResolvedValue(profile);
    const click = interaction('a', refresh.custom_id);
    await command.buttonInteraction(click);
    expect(count.mock.calls[0][0]).toEqual({
        GuildId: '456',
        $or: [{ Total: { $gt: 900 } }, { Total: 900, UserId: { $lt: '123' } }],
    });
    const page = JSON.stringify(click.editReply.mock.calls[0]);
    expect(page).toContain('Next harvest <t:');
    expect(page).toContain('Check Crops');
    expect(page).toContain('Fish Cooler:** `5` / `80`');
    profile.FarmPlot[0].CropGrowTime = Date.now() - 100;
    await command.buttonInteraction(click);
    expect(JSON.stringify(click.editReply.mock.calls[1])).toContain('**1** ready to harvest');
});

test('Find Me loads only the matching ten-player page in deterministic rank order', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'a');
    spyOn(Balance, 'countDocuments')
        .mockResolvedValueOnce(23)
        .mockResolvedValueOnce(11)
        .mockResolvedValueOnce(2);
    spyOn(Balance, 'findOne').mockReturnValue({ lean: async () => ({ Total: 1500 }) });
    const query = {
        sort: mock(() => query),
        skip: mock(() => query),
        limit: mock(() => query),
        lean: async () => [
            { UserId: '101', Total: 1500 },
            { UserId: user.id, Total: 1500 },
        ],
    };
    const find = spyOn(Balance, 'find').mockReturnValue(query);
    const edit = mock(async () => undefined);
    const collector = { on: () => collector, once: () => collector };
    const click = {
        ...interaction('a', 'economy_baltop_mine_123'),
        deferred: true,
        editReply: edit,
        message: { id: 'a', edit, createMessageComponentCollector: () => collector },
    };
    await command.buttonInteraction(click);
    expect(find.mock.calls[0]).toEqual([{ GuildId: '456' }, { _id: 0, Total: 1, UserId: 1 }]);
    expect(query.sort).toHaveBeenCalledWith({ Total: -1, UserId: 1 });
    expect(query.skip).toHaveBeenCalledWith(10);
    expect(query.limit).toHaveBeenCalledWith(10);
    const [header, divider, rows, count, bottom, controls] =
        edit.mock.calls[0][0].components[0].toJSON().components;
    expect(header.content).toBe('# 💎 Hall of Fame\n\n> Page: 2/3');
    expect(divider).toMatchObject({
        type: ComponentType.Separator,
        spacing: SeparatorSpacingSize.Small,
    });
    expect(bottom).toEqual(divider);
    expect(rows.content).toBe(
        '🔹 **#11** <@101>\n\u3000\u3000💰 `1,500`\n\n' +
            '🔹 **#12** <@123> **(you)**\n\u3000\u3000💰 `1,500`'
    );
    expect(count.content).toBe('-# 23 ranked');
    expect(controls.components[1]).toMatchObject({ label: 'Find Me', disabled: true });

    await command.buttonInteraction({ ...click, customId: 'economy_baltop_123' });
    const single = edit.mock.calls[1][0].components[0].toJSON().components;
    expect(single[0].content.trim()).toBe('# 💎 Hall of Fame');
    expect(single[2].content).toStartWith('🥇 **#1** <@101>\n');
    expect(single[2].content).toContain('\n\n🥈 **#2** <@123> **(you)**\n');
    expect(single.at(-1).components).toHaveLength(1);
});

test('activity results return to a usable inventory without overwriting later navigation', async () => {
    const command = new EconomyCommand();
    await openPanel(command, 'activity');
    const original = globalThis.setTimeout;
    let expire: () => Promise<void>;
    spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay, ...args) => {
        if (delay === 10_000) {
            expire = callback;
            return original(() => undefined, delay).unref();
        }
        return original(callback, delay, ...args);
    });
    const profile = new Balance({
        IdJoined: '123-456',
        UserId: user.id,
        GuildId: guild.id,
        Bank: 500,
        Total: 500,
        Items: { FishingRod: true },
        Boosts: { FishBag: 20 },
    });
    spyOn(profile, 'save').mockResolvedValue(profile);
    const read = spyOn(Balance, 'findOneAndUpdate').mockClear().mockResolvedValue(profile);
    spyOn(Math, 'random').mockReturnValue(0.5);
    const fish = interaction('activity', 'economy_fish_123');
    await command.buttonInteraction(fish);
    expect(fish.deferUpdate).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(fish.editReply.mock.calls[0][0].files[0].name).toBe('Trout.png');
    await expire();
    expect(fish.editReply.mock.calls[1][0].attachments).toEqual([]);
    const inventory = interaction('activity', 'economy_items_123');
    await command.buttonInteraction(inventory);
    const back = inventory.editReply.mock.calls[0][0].components[0].toJSON().components.at(-1)
        .components[0];
    expect(back.custom_id).toBe('economy_home_123');
    expect(back.disabled).not.toBe(true);

    const farm = interaction('activity', 'economy_farm_123');
    await command.buttonInteraction(farm);
    expect(farm.editReply.mock.calls[0][0].files[0].name).toBe('Lettuce.png');
    // Leave the result while its automatic refresh is waiting on the database.
    const pending = Promise.withResolvers();
    read.mockReturnValueOnce(pending.promise);
    const refresh = expire();
    await command.buttonInteraction(interaction('activity', 'economy_home_123'));
    pending.resolve(profile);
    await refresh;
    expect(farm.editReply).toHaveBeenCalledTimes(1);
});
