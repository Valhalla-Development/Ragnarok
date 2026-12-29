import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { Types } from 'mongoose';
import Balance from '../src/mongo/Balance.js';
import { Economy } from '../src/utils/Economy.js';
import { runPlantAction } from '../src/utils/economy/PlantService.js';
import { runShopAction } from '../src/utils/economy/ShopService.js';

afterEach(() => mock.restore());

function profile(version?: number) {
    return Balance.hydrate({
        _id: new Types.ObjectId(),
        __v: version,
        IdJoined: '123-456',
        Bank: 50_000,
        Total: 50_200,
        Items: { FarmingTools: true, CornSeeds: 5 },
        Boosts: { FarmPlot: 10, SeedBag: 80 },
    });
}

test('shop saves compare both observed balances and inventory version at the driver boundary', async () => {
    const save = spyOn(Balance.collection, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    const doc = profile(4);
    expect((await runShopAction(doc, 'buy', 'corn', 2)).ok).toBe(true);
    const [filter, update] = save.mock.calls[0];
    expect(filter).toMatchObject({ __v: 4, Bank: 50_000, Total: 50_200 });
    expect(update).toMatchObject({
        $inc: { __v: 1 },
        $set: { Bank: 44_000, Total: 44_200, 'Items.CornSeeds': 25 },
    });
});

test('a competing profile update rejects the stale sale or planting even without an initial version', async () => {
    const save = spyOn(Balance.collection, 'updateOne').mockResolvedValue({ matchedCount: 0 });
    await expect(runPlantAction(profile(), 'corn', 1)).rejects.toMatchObject({
        name: 'VersionError',
    });
    expect(save.mock.calls[0][0].__v).toEqual({ $exists: false });
    const seller = profile(1);
    seller.Items.Trout = 2;
    await expect(runShopAction(seller, 'sell', 'fish')).rejects.toMatchObject({
        name: 'VersionError',
    });
});

test('invalid quantities cannot create fractional seeds or plots', async () => {
    const save = spyOn(Balance.collection, 'updateOne');
    for (const count of [-1, 0, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect((await runPlantAction(profile(), 'corn', count)).ok).toBe(false);
        expect((await runShopAction(profile(), 'buy', 'corn', count)).ok).toBe(false);
    }
    expect(save).not.toHaveBeenCalled();
});

function click(id: string, customId = '') {
    return {
        id,
        customId,
        user: { id: '123' },
        guild: { id: '456' },
        deferred: false,
        deferUpdate() {
            this.deferred = true;
            return Promise.resolve();
        },
        reply: mock(async () => undefined),
        editReply: mock(async () => undefined),
    };
}

test('simultaneous confirm clicks only consume the displayed shop or planting selection once', async () => {
    const save = spyOn(Balance.collection, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    spyOn(Balance, 'findOneAndUpdate').mockImplementation(() => Promise.resolve(profile(0)));
    const economy = new Economy('123');
    for (const mode of ['shop', 'plant']) {
        const open = click('initial');
        if (mode === 'shop') {
            await economy.processShopAction(open, 'corn');
        } else {
            await economy.plant(open);
        }
        const component = open.editReply.mock.calls[0][0].components[0].toJSON();
        const confirm = component.components.at(-1).components[0].custom_id;
        const first = click('first', confirm);
        const second = click('second', confirm);
        const execute =
            mode === 'shop'
                ? economy.processShopConfirm.bind(economy)
                : economy.processPlant.bind(economy);
        await Promise.all([execute(first), execute(second)]);
        expect(first.editReply).toHaveBeenCalledTimes(1);
        expect(second.reply).toHaveBeenCalledTimes(1);
    }
    expect(save).toHaveBeenCalledTimes(2);
});
