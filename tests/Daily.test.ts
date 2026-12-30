import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { MessageFlags } from 'discord.js';
import { Daily } from '../src/commands/fun/Daily.js';
import { config } from '../src/config/Config.js';
import { DailyDeck, DailyScore } from '../src/mongo/DailyGame.js';

const key = config.VALHALLA_API_KEY;
afterEach(() => {
    mock.restore();
    config.VALHALLA_API_KEY = key;
});

function control(customId = '', guess?: string, user = '31', guildId = '41') {
    return {
        customId,
        guildId,
        user: { id: user },
        isButton: () => guess === undefined,
        isModalSubmit: () => guess !== undefined,
        fields: { getTextInputValue: () => guess },
        deferReply: mock(() => Promise.resolve()),
        editReply: mock(() => Promise.resolve()),
        deferUpdate: mock(() => Promise.resolve()),
        reply: mock(() => Promise.resolve()),
        followUp: mock(() => Promise.resolve()),
        showModal: mock(() => Promise.resolve()),
    };
}
function view(i: ReturnType<typeof control>) {
    return JSON.stringify(i.editReply.mock.calls[0][0]);
}
function action(i: ReturnType<typeof control>, label: string) {
    const rows = i.editReply.mock.calls[0][0].components[0].toJSON().components;
    return rows.flatMap((r) => r.components ?? []).find((b) => b.label === label).custom_id;
}

function setup() {
    const day = '2030-01-19';
    let now = Date.parse(`${day}T18:00:00Z`);
    spyOn(Date, 'now').mockImplementation(() => now);
    config.VALHALLA_API_KEY = 'test';
    const store = new Map();
    const draw = spyOn(DailyDeck, 'findOneAndUpdate').mockImplementation((_filter, update) =>
        Promise.resolve(update.$setOnInsert)
    );
    const get = spyOn(axios, 'get').mockImplementation((_, { params }) =>
        Promise.resolve({
            data: {
                seed: params.seed,
                theme: 'nature',
                rounds: ['wolf', 'pine', 'seed', 'tree', 'hail'].map((word, index) =>
                    index % 2 === 0
                        ? {
                              mode: 'scramble',
                              prompt: { clue: 'Letters', scrambled: [...word].reverse().join('') },
                              solution: { word },
                              difficulty: 'easy',
                          }
                        : {
                              mode: 'quiz',
                              prompt: { clue: 'A clue', choices: ['wind', word, 'twig', 'star'] },
                              solution: { word, choice: 2 },
                              difficulty: 'easy',
                          }
                ),
            },
        })
    );
    spyOn(DailyScore, 'findById').mockImplementation((id) => ({
        lean: () => Promise.resolve(store.get(id) ?? null),
    }));
    const save = spyOn(DailyScore, 'findOneAndUpdate').mockImplementation((filter, update) => {
        const id = filter._id;
        const old = store.get(id);
        if (update.$setOnInsert) {
            if (!old) {
                store.set(id, update.$setOnInsert);
            }
        } else {
            if (!old || old.Round !== filter.Round || old.ExpiresAt <= filter.ExpiresAt.$gt) {
                return Promise.resolve(null);
            }
            store.set(id, {
                ...old,
                ...update.$set,
                Round: old.Round + update.$inc.Round,
                Score: old.Score + update.$inc.Score,
            });
        }
        return Promise.resolve(store.get(id));
    });
    const command = new Daily();
    const play = async (guild = '41', user = '31') => {
        const slash = control('', undefined, user, guild);
        await command.daily(false, slash);
        return slash;
    };
    return {
        command,
        play,
        store,
        draw,
        get,
        save,
        day,
        midnight: () => {
            now = Date.parse('2030-01-20T00:00:00Z');
        },
    };
}

test('members share one daily draw per server, with private controls and a new draw at midnight', async () => {
    const { play, draw, get, store, midnight, command, day } = setup();
    const [first, second] = await Promise.all([play('42'), play('42', '32')]);
    expect(first.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(get).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
    const { params } = get.mock.calls[0][1];
    expect(params).toMatchObject({ count: 5, mode: 'mixed' });
    for (const player of [first, second]) {
        expect(view(player)).not.toContain(params.seed);
        expect(view(player)).not.toContain('wolf');
        expect(view(player)).toContain('F L O W');
    }
    expect(store.get(`42:${day}:31`).ExpiresAt.toISOString()).toBe('2030-01-20T00:00:00.000Z');
    await play('43');
    expect(get.mock.calls[1][1].params.seed).not.toBe(params.seed);
    const late = control(action(first, 'Pass'), undefined, '31', '42');
    midnight();
    await command.button(late);
    expect(late.reply.mock.calls[0][0].content).toContain('ended');
    await play('42');
    expect(draw).toHaveBeenCalledTimes(3);
});

test('a race advances one round, pause resumes progress, and a completed score cannot be replayed', async () => {
    const { play, command, store, day, get } = setup();
    const first = await play();
    const answer = control(action(first, 'Answer'));
    await command.button(answer);
    const modal = answer.showModal.mock.calls[0][0].toJSON();
    expect(JSON.stringify(modal)).toContain('FLOW');
    const wrongPlayer = control(modal.custom_id, 'wolf', '32');
    await command.submit(wrongPlayer);
    expect(wrongPlayer.reply).toHaveBeenCalledTimes(1);
    const wrongGuild = control(modal.custom_id, 'wolf', '31', '43');
    await command.submit(wrongGuild);
    expect(wrongGuild.reply).toHaveBeenCalledTimes(1);
    const correct = control(modal.custom_id, ' Wolf ');
    const duplicate = control(modal.custom_id, 'wolf');
    await Promise.all([command.submit(correct), command.submit(duplicate)]);
    expect(duplicate.followUp).toHaveBeenCalledTimes(1);
    expect(view(correct)).toContain('Round 2/5');
    const pause = control(action(correct, 'Pause'));
    await command.button(pause);
    expect(view(pause)).toContain('paused');
    const resumed = await play();
    expect(view(resumed)).toContain('Round 2/5');
    const next = control(action(resumed, 'B · pine'));
    await command.button(next);
    expect(view(next)).toContain('2 pts');
    const pass = control(action(next, 'Pass'));
    await command.button(pass);
    const miss = control(action(pass, 'A · wind'));
    await command.button(miss);
    const finish = control(action(miss, 'Pass'));
    await command.button(finish);
    expect(view(finish)).toContain('2/5');
    expect(store.get(`41:${day}:31`)).toMatchObject({
        Score: 2,
        Round: 5,
        FinishedAt: expect.any(Date),
    });
    expect(view(await play())).toContain('Challenge complete');
    expect(get).toHaveBeenCalledTimes(1);
});

test('a failed pack never consumes a turn, and standings filter by guild and completed games', async () => {
    const { play, command, save, get, day } = setup();
    get.mockRejectedValueOnce({ response: { status: 404 } });
    expect(view(await play('44'))).toContain('v1.3.0');
    expect(save).not.toHaveBeenCalled();
    expect(view(await play('44'))).toContain('Round 1/5');
    const sort = mock(() => ({
        limit: () => ({ lean: () => Promise.resolve([{ UserId: '31', Score: 4 }]) }),
    }));
    const find = spyOn(DailyScore, 'find').mockReturnValue({ sort });
    const slash = control();
    await command.daily(true, slash);
    expect(find.mock.calls[0][0]).toEqual({ Challenge: `41:${day}`, Round: 5 });
    expect(sort).toHaveBeenCalledWith({ Score: -1, FinishedAt: 1, UserId: 1 });
    expect(view(slash)).toContain('<@31> · 4/5');
    expect(get).toHaveBeenCalledTimes(2);
});
