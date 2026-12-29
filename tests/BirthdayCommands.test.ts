import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { MessageFlags } from 'discord.js';
import moment from 'moment';
import { Birthday } from '../src/commands/fun/Birthday.js';
import { BirthdayContext } from '../src/context/Birthday.js';
import BirthdayConfig from '../src/mongo/BirthdayConfig.js';
import Birthdays from '../src/mongo/Birthdays.js';

afterEach(() => mock.restore());

function setup() {
    spyOn(BirthdayConfig, 'exists').mockResolvedValue({ _id: 'enabled' });
    const user = { id: 'user' };
    const members = {
        cache: new Map([[user.id, user]]),
        list: mock(
            async () =>
                new Map([
                    [user.id, user],
                    ['other', { id: 'other' }],
                ])
        ),
    };
    const reply = mock(async () => ({ id: 'reply', resource: null }));
    const interaction = {
        user,
        guild: { id: 'guild', memberCount: 2, members },
        isButton: () => false,
        deferReply: mock(async () => {}),
        deferred: true,
        reply,
        editReply: reply,
    };
    return { interaction, members, command: new Birthday() };
}

test('birthday-set saves just the month/day and leaves all announcement claims intact', async () => {
    const { interaction, command } = setup();
    const update = spyOn(Birthdays, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    await command.set('02/29', interaction);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(update).toHaveBeenCalledWith(
        { UserId: 'user' },
        { $set: { Date: '02/29' } },
        { upsert: true }
    );
    expect(JSON.stringify(interaction.editReply.mock.calls[0])).toContain('February 29th');
    await command.set('04/31', interaction);
    await command.set('02/28/1996', interaction);
    expect(update).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(interaction.editReply.mock.calls)).not.toContain('1996');
});

test('slash and context birthday lookups recognize today and hide legacy birth years', async () => {
    const { interaction, command } = setup();
    const lookup = spyOn(Birthdays, 'findOne').mockReturnValue({
        lean: async () => ({ Date: moment().format('MM/DD') + '/2000' }),
    });
    await command.birthday(null, interaction);
    await new BirthdayContext().birthdayContext({
        ...interaction,
        targetMember: {},
        targetId: 'other',
    });
    expect(lookup.mock.calls[1][0]).toEqual({ UserId: 'other' });
    for (const call of interaction.editReply.mock.calls) {
        expect(JSON.stringify(call)).toContain('today');
        expect(JSON.stringify(call)).not.toContain('2000');
    }
    expect(interaction.editReply).toHaveBeenCalledTimes(2);
    await command.birthday({ id: 'outsider' }, interaction);
    await new BirthdayContext().birthdayContext({
        ...interaction,
        targetMember: null,
        targetId: 'outsider',
    });
    expect(lookup).toHaveBeenCalledTimes(2);
});

test('birthday list scopes its query to one roster and never renders an unrelated member', async () => {
    const { interaction, members, command } = setup();
    const find = spyOn(Birthdays, 'find').mockReturnValue({
        lean: async () => [
            { UserId: 'other', Date: moment().format('MM/DD') },
            { UserId: 'outsider', Date: '12/31' },
        ],
    });
    await command.list(interaction);
    expect(members.list).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][0]).toEqual({ UserId: { $in: ['user', 'other'] } });
    const rendered = JSON.stringify(interaction.editReply.mock.calls[0]);
    expect(rendered).toContain('today');
    expect(rendered).not.toContain('outsider');
});

test('large servers never trigger a full roster request and partial lists are labeled', async () => {
    const { interaction, members, command } = setup();
    interaction.guild.memberCount = 20_000;
    spyOn(Birthdays, 'find').mockReturnValue({
        lean: async () => [{ UserId: 'user', Date: '06/18' }],
    });
    await command.list(interaction);
    expect(members.list).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.editReply.mock.calls[0])).toContain('known members only');
});

test('deletion is private and available even after birthday announcements are disabled', async () => {
    const { interaction, command } = setup();
    spyOn(BirthdayConfig, 'exists').mockResolvedValue(null);
    const remove = spyOn(Birthdays, 'deleteOne').mockResolvedValue({ deletedCount: 1 });
    await command.deleteBirthday(interaction);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(remove).toHaveBeenCalledWith({ UserId: 'user' });
});
