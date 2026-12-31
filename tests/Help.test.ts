import './Environment.js';
import { beforeAll, expect, mock, test } from 'bun:test';
import { importx } from '@discordx/importer';
import type { ICategory } from '@discordx/utilities';
import {
    ChannelType,
    ComponentType,
    InteractionType,
    MessageFlags,
    PermissionsBitField,
    SeparatorSpacingSize,
} from 'discord.js';
import { Client, type DApplicationCommand, MetadataStorage } from 'discordx';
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

test('public /help opens the original Command Center with permission-aware categories', async () => {
    const interaction = request();
    await new InteractionCreate().onInteraction([interaction], client);
    const response = interaction.reply.mock.calls[0][0];
    expect(response.flags).toBe(MessageFlags.IsComponentsV2);
    const container = response.components[0].toJSON();
    expect(container.accent_color).toBeUndefined();
    const [header, divider, prompt, row] = container.components;
    expect(header.content).toBe(
        "# 🚀 **Ragnarok Command Center**\n> 👋 **Welcome to Ragnarok's command hub!**"
    );
    expect(divider.spacing).toBe(SeparatorSpacingSize.Large);
    expect(prompt.content).toStartWith('## 📂 **Command Categories**');
    expect(row.components[0].placeholder).toBe('🎯 Choose a command category...');
    const guide = JSON.stringify(response.components);
    expect(guide).toContain('Economy');
    expect(guide).not.toContain('Hidden');
    expect(guide).not.toContain('Moderation');
    expect(interaction.guild.commands.fetch).not.toHaveBeenCalled();
});

test('search shows registered arguments and a cached clickable command, even without network access', async () => {
    const interaction = request('/ASK');
    await client.executeInteraction(interaction);
    expect(interaction.reply.mock.calls[0][0].flags).toContain(MessageFlags.Ephemeral);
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

function selection(category: string) {
    return {
        ...request(),
        type: InteractionType.MessageComponent,
        isAnySelectMenu: () => true,
        customId: 'helpSelect',
        values: [`help-${category}`],
        update: mock(async () => undefined),
        message: { interactionMetadata: { user: { id: '123' } } },
    };
}

test('category navigation checks ownership with current interaction metadata', async () => {
    const menu = selection('economy');
    menu.message.interactionMetadata.user.id = 'another';
    await client.executeInteraction(menu);
    expect(menu.update).not.toHaveBeenCalled();
    expect(menu.reply.mock.calls[0][0].flags).toContain(MessageFlags.Ephemeral);
    menu.message.interactionMetadata.user = menu.user;
    await client.executeInteraction(menu);
    expect(JSON.stringify(menu.update.mock.calls[0])).toContain('/withdraw');
});

test('Miscellaneous uses linked commands, indented descriptions and an unselected category picker', async () => {
    const menu = selection('miscellaneous');
    await client.executeInteraction(menu);
    const panel = menu.update.mock.calls[0][0].components[0].toJSON();
    const [header, first, list, last, row] = panel.components;
    expect(header.content).toStartWith('# 🚀 **Ragnarok Command Center**');
    expect(first.spacing).toBe(SeparatorSpacingSize.Large);
    expect(list.content).toStartWith('## 🔧 **Miscellaneous Commands**\n\n');
    expect(list.content).toContain(
        '> 🔹 **</ask:123>**\n> \u200b \u200b \u200b *Ask the AI chatbot a question.*'
    );
    expect(list.content).not.toContain('/help');
    expect(last.spacing).toBe(SeparatorSpacingSize.Small);
    expect(row.type).toBe(ComponentType.ActionRow);
    expect(row.components[0].placeholder).toBe('🎯 Choose a command category...');
    for (const option of row.components[0].options) {
        expect(option.default).toBeFalsy();
    }
    expect(menu.guild.commands.fetch).not.toHaveBeenCalled();
});

test('Fun lists every registered game and fits a single Discord response with full-length IDs', async () => {
    const menu = selection('fun');
    const fun = MetadataStorage.instance.applicationCommandSlashes.filter(
        (cmd: DApplicationCommand & ICategory) => cmd.category === 'Fun'
    );
    for (const cmd of fun) {
        const id = String(10n ** 19n + BigInt(menu.guild.commands.cache.size));
        menu.guild.commands.cache.set(id, { type: 1, name: cmd.name, id });
    }
    await client.executeInteraction(menu);
    const { components } = menu.update.mock.calls[0][0].components[0].toJSON();
    const text = components.map((item) => item.content).join('');
    for (const name of [
        'wordsearch',
        'wordquiz',
        'daily',
        'dictionary',
        'scramble',
        'hangman',
        'wotd',
    ]) {
        expect(text).toContain(`</${name}:`);
    }
    for (const cmd of fun) {
        expect(text).toContain(`</${cmd.name}:`);
    }
    expect(text.length).toBeLessThanOrEqual(4000);
});

test('owner-only tools appear only in private searches even for an administrator', async () => {
    const { config } = await import('../src/config/Config.js');
    const original = config.OWNER_IDS;
    try {
        config.OWNER_IDS = ['123'];
        const menu = selection('hidden');
        menu.memberPermissions.add('Administrator');
        await client.executeInteraction(menu);
        const browser = JSON.stringify(menu.update.mock.calls[0]);
        expect(browser).toContain('Moderation');
        expect(browser).not.toContain('Hidden');
        expect(browser).not.toContain('/emit');
        const search = request('emit');
        search.memberPermissions.add('Administrator');
        await client.executeInteraction(search);
        const response = search.reply.mock.calls[0][0];
        expect(response.flags).toContain(MessageFlags.Ephemeral);
        expect(JSON.stringify(response.components)).toContain('/emit');
    } finally {
        config.OWNER_IDS = original;
    }
});

test('game help documents scoring, entry formats and the UTC reset', async () => {
    for (const [name, details] of [
        ['wordsearch', 'A2-D5'],
        ['wordquiz', '25-second'],
        ['scramble', 'Shuffle'],
        ['daily', 'midnight UTC'],
        ['hangman', '!stop'],
        ['wotd', 'Merriam-Webster'],
        ['dictionary', 'letters:teaf'],
    ]) {
        const slash = request(name);
        await client.executeInteraction(slash);
        const text = JSON.stringify(slash.reply.mock.calls[0][0].components);
        expect(text).toContain(details);
        if (name !== 'wotd') expect(text).toContain('enable the Valhalla word service');
    }
});

test('DiscordX registers theme autocomplete and exposes public catalog choices without a game request', async () => {
    const { config } = await import('../src/config/Config.js');
    const { default: axios } = await import('axios');
    const { spyOn } = await import('bun:test');
    const original = config.VALHALLA_API_KEY;
    const get = spyOn(axios, 'get').mockResolvedValue({
        data: { themes: ['nature', 'travel'], difficulties: ['easy'], modes: ['quiz'] },
    });
    try {
        config.VALHALLA_API_KEY = 'test';
        for (const commandName of ['wordquiz', 'wordsearch', 'scramble']) {
            const interaction = {
                ...request(),
                commandName,
                type: InteractionType.ApplicationCommandAutocomplete,
                options: {
                    data: [],
                    getFocused: (full: boolean) => (full ? { name: 'theme', value: 'nat' } : 'nat'),
                },
                isAutocomplete: () => true,
                respond: mock(() => Promise.resolve()),
            };
            await new InteractionCreate().onInteraction([interaction], client);
            expect(interaction.respond).toHaveBeenCalledWith([{ name: 'nature', value: 'nature' }]);
        }
        expect(get).toHaveBeenCalledTimes(1);
        expect(get.mock.calls[0][0]).toEndWith('/games');
    } finally {
        config.VALHALLA_API_KEY = original;
        get.mockRestore();
    }
});
