import './Environment.js';
import { beforeAll, expect, mock, test } from 'bun:test';
import { importx } from '@discordx/importer';
import { ChannelType, InteractionType, MessageFlags, PermissionsBitField } from 'discord.js';
import { Client } from 'discordx';
import { InteractionCreate } from '../src/events/InteractionCreate.js';

const client = new Client({ intents: [], silent: true });

beforeAll(async () => {
    await importx(`${process.cwd()}/src/{events,commands,context}/**/*.ts`);
    await client.build();
});

function request(query?: string) {
    const user = { id: '123' };
    const commands = {
        cache: new Map([['123', { type: 1, id: '123', name: 'ask' }]]),
        fetch: mock(() => {
            throw new Error('Unexpected network lookup');
        }),
    };
    return {
        user,
        commandName: 'help',
        guildId: '456',
        guild: { id: '456', commands },
        type: InteractionType.ApplicationCommand,
        channel: { type: ChannelType.GuildAnnouncement, isTextBased: () => true },
        isPrimaryEntryPointCommand: () => false,
        isButton: () => false,
        isAutocomplete: () => false,
        isRepliable: () => true,
        isCommand: () => true,
        isAnySelectMenu: () => false,
        isContextMenuCommand: () => false,
        isChatInputCommand: () => true,
        memberPermissions: new PermissionsBitField(),
        options: {
            data: [],
            getString: () => query,
            getFocused: () => ({ name: 'search', value: query, toString: () => query }),
        },
        reply: mock(async () => undefined),
    };
}

test('real DiscordX routing builds a private, permission-aware command guide', async () => {
    const interaction = request();
    await new InteractionCreate().onInteraction([interaction], client);
    const response = interaction.reply.mock.calls[0][0];
    expect(response.flags).toContain(MessageFlags.Ephemeral);
    const guide = JSON.stringify(response.components);
    expect(guide).toContain('Economy');
    expect(guide).not.toContain('Hidden');
    expect(guide).not.toContain('Moderation');
    expect(interaction.guild.commands.fetch).not.toHaveBeenCalled();
});

test('search shows registered arguments and a cached clickable command, even without network access', async () => {
    const interaction = request('/ASK');
    await client.executeInteraction(interaction);
    const detail = JSON.stringify(interaction.reply.mock.calls[0][0].components);
    expect(detail).toContain('</ask:123>');
    expect(detail).toContain('**query** (required)');
    expect(detail).toContain('**private**');
    expect(detail).toContain('OpenRouter');
});

test('autocomplete routes through the event and filters commands by current permissions', async () => {
    const interaction = {
        ...request(),
        type: InteractionType.ApplicationCommandAutocomplete,
        options: {
            data: [],
            getFocused: (full: boolean) => (full ? { name: 'search', value: 'purge' } : 'purge'),
        },
        isAutocomplete: () => true,
        respond: mock(async () => undefined),
    };
    const events = new InteractionCreate();
    await events.onInteraction([interaction], client);
    expect(interaction.respond).toHaveBeenCalledWith([]);
    interaction.memberPermissions.add('ManageMessages');
    await events.onInteraction([interaction], client);
    expect(interaction.respond.mock.calls[1][0][0].value).toBe('purge');
});

test('category navigation checks ownership with current interaction metadata', async () => {
    const menu = {
        ...request(),
        type: InteractionType.MessageComponent,
        isAnySelectMenu: () => true,
        customId: 'helpSelect',
        values: ['help-economy'],
        update: mock(async () => undefined),
        message: { interactionMetadata: { user: { id: 'another' } } },
    };
    await client.executeInteraction(menu);
    expect(menu.update).not.toHaveBeenCalled();
    menu.message.interactionMetadata.user = menu.user;
    await client.executeInteraction(menu);
    expect(JSON.stringify(menu.update.mock.calls[0])).toContain('/withdraw');
});
