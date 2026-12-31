import { Category, type ICategory } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ApplicationCommandType,
    type AutocompleteInteraction,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    type PermissionsBitField,
    SeparatorSpacingSize,
    StringSelectMenuBuilder,
    type StringSelectMenuInteraction,
    TextDisplayBuilder,
} from 'discord.js';
import {
    type Client,
    type DApplicationCommand,
    Discord,
    MetadataStorage,
    SelectMenuComponent,
    Slash,
    SlashOption,
} from 'discordx';
import { config, isValhallaEnabled } from '../../config/Config.js';

type Command = DApplicationCommand & ICategory;

function visibleCommands(userId: string, permissions: Readonly<PermissionsBitField> | null) {
    return MetadataStorage.instance.applicationCommandSlashes
        .filter((cmd: Command) => {
            if (
                !cmd.category ||
                (cmd.category === 'Hidden' && !config.OWNER_IDS.includes(userId))
            ) {
                return false;
            }
            const required = cmd.defaultMemberPermissions;
            // Discord can serialize permission bitfields as decimal strings.
            if (typeof required === 'string') {
                return /^\d+$/.test(required) && Boolean(permissions?.has(BigInt(required)));
            }
            return !required || Boolean(permissions?.has(required));
        })
        .sort((left, right) => left.name.localeCompare(right.name));
}

function normalize(query: string) {
    return query.trim().toLowerCase().replace(/^\//, '');
}

function matches(cmd: Command, term: string) {
    return [cmd.name, cmd.category, cmd.description].some((text) =>
        text?.toLowerCase().includes(term)
    );
}

async function suggest(interaction: AutocompleteInteraction) {
    const term = normalize(interaction.options.getFocused());
    const commands = visibleCommands(interaction.user.id, interaction.memberPermissions);
    const choices = commands
        .filter((cmd) => matches(cmd, term))
        .sort((a, b) => Number(b.name.startsWith(term)) - Number(a.name.startsWith(term)))
        .slice(0, 25)
        .map((cmd) => ({
            name: `/${cmd.name} · ${cmd.description}`.slice(0, 100),
            value: cmd.name,
        }));
    await interaction.respond(choices);
}

function usageNotes(name: string): string[] {
    if (name === 'ask') {
        return [
            config.OPENROUTER_API_KEY.trim()
                ? 'Use `private:true` to skip saved history. OpenRouter processes the question and quota still applies.'
                : 'AI chat is unavailable until the bot owner configures OpenRouter.',
        ];
    }
    if (name === 'economy') {
        return [
            'Claim rewards when the timers expire. Deposit wallet coins to protect them from heists. Use **Refresh** to check your crops.',
        ];
    }
    const guides: Record<string, string> = {
        wordsearch:
            'Find words together in five minutes. Tap **Answer** with a word or two end cells like `A2-D5`. Either direction counts.',
        wordquiz:
            'One guess per player on each 25-second clue. The first correct choice earns one point. Ties share the win.',
        scramble:
            'Race to solve one word in three minutes. **Shuffle** gives you a private rearrangement. Try plain `/scramble` on older servers.',
        daily: 'Play five private clues with one guess each. Resume with `/daily` until midnight UTC. Use `/daily standings:true` for today’s server scores.',
        hangman:
            'Guess in the game thread within 30 seconds of each turn. Type `!stop` to finish early.',
        dictionary:
            'Use `/dictionary word:part-time` for a definition or `/dictionary pattern:____ letters:teaf` to find four-letter words. Results are private.',
        wotd: 'See the daily definition privately. The Valhalla word changes at midnight UTC. Merriam-Webster supplies a fallback.',
    };
    const guide = guides[name];
    if (!guide) {
        return [];
    }
    const notes = [guide];
    if (['wordsearch', 'wordquiz', 'scramble'].includes(name)) {
        notes.push(
            'Use the same seed and settings to repeat a puzzle. Only the host can cancel or replay the board.'
        );
    }
    if (name !== 'wotd' && !isValhallaEnabled()) {
        notes.push('The bot owner needs to enable the Valhalla word service.');
    }
    return notes;
}

/** Command registration fills Discord's caches. Missing IDs fall back to plain slash names. */
function helpPanel(
    interaction: CommandInteraction | StringSelectMenuInteraction,
    client: Client,
    search = '',
    category?: string
) {
    const commands: Command[] = visibleCommands(interaction.user.id, interaction.memberPermissions);
    // Discover categories after DiscordX has built its registry. Owner tools stay in private search.
    const categories = new Set<string>();
    for (const cmd of commands) {
        if (cmd.category && cmd.category !== 'Hidden' && cmd.name !== 'help') {
            categories.add(cmd.category);
        }
    }
    const groups = [...categories];
    const term = normalize(search);
    const selected =
        groups.length === 1 ? groups[0] : groups.find((name) => name.toLowerCase() === category);
    const exact = term && commands.find((cmd) => cmd.name === term);
    const ids = new Map<string, string>();
    for (const manager of [client.application?.commands, interaction.guild?.commands]) {
        for (const cmd of manager?.cache.values() ?? []) {
            if (cmd.type === ApplicationCommandType.ChatInput) {
                ids.set(cmd.name, cmd.id);
            }
        }
    }
    const mention = (name: string) =>
        ids.has(name) ? `</${name}:${ids.get(name)}>` : `\`/${name}\``;
    const username = client.user?.username ?? 'Ragnarok';
    const panel = new ContainerBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `# 🚀 **${username} Command Center**\n> 👋 **Welcome to ${username}'s command hub!**`
            )
        )
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Large));

    const entry = (cmd: Command) =>
        `> 🔹 **${mention(cmd.name)}**\n> \u200b \u200b \u200b *${cmd.description.trim()}*`;
    let lines: string[];
    if (exact) {
        lines = [
            entry(exact),
            '',
            ...[...exact.options]
                .reverse()
                .map(
                    (option) =>
                        `- **${option.name}**${option.required ? ' (required)' : ''} · ${option.description}`
                ),
            ...usageNotes(exact.name),
        ];
    } else if (term || selected) {
        const results = commands.filter((cmd) =>
            term ? matches(cmd, term) : cmd.category === selected && cmd.name !== 'help'
        );
        const heading = term ? '🔎 **Search Results**' : `🔧 **${selected} Commands**`;
        const shown = term ? results.slice(0, 20) : results;
        lines = [`## ${heading}`, '', ...shown.map(entry)];
        if (results.length > shown.length) {
            lines.push('Showing the first 20 results. Try a more specific search.');
        } else if (!results.length) {
            lines.push('No matching commands here. Choose a category or try another keyword.');
        }
    } else {
        lines = [
            '## 📂 **Command Categories**',
            '',
            '> **Choose a category below to explore available commands**',
            '> Each category contains specialized commands for different features',
        ];
    }

    panel.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    if (groups.length > 1 || (term && groups.length === 1)) {
        if (selected || term) {
            panel.addSeparatorComponents((separator) =>
                separator.setSpacing(SeparatorSpacingSize.Small)
            );
        }
        const menu = new StringSelectMenuBuilder()
            .setCustomId('helpSelect')
            .setPlaceholder('🎯 Choose a command category...')
            .addOptions(
                ...groups.map((name) => ({
                    label: `🔧 ${name}`,
                    value: `help-${name.toLowerCase()}`,
                }))
            );
        panel.addActionRowComponents((row) => row.addComponents(menu));
    }
    return { allowedMentions: { parse: [] }, components: [panel] };
}

@Discord()
@Category('Miscellaneous')
export class Help {
    @Slash({ description: 'Browse commands or search by name and keyword.' })
    async help(
        @SlashOption({
            autocomplete: suggest,
            description:
                'Try a command like ask, a category like economy, or a keyword like birthday',
            maxLength: 80,
            name: 'search',
            type: ApplicationCommandOptionType.String,
        })
        search: string | undefined,
        interaction: CommandInteraction,
        client: Client
    ) {
        await interaction.reply({
            ...helpPanel(interaction, client, search),
            flags: search
                ? [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2]
                : MessageFlags.IsComponentsV2,
        });
    }

    @SelectMenuComponent({ id: 'helpSelect' })
    async handle(interaction: StringSelectMenuInteraction, client: Client) {
        const { message } = interaction;
        const owner = message.interactionMetadata?.user.id ?? message.interaction?.user.id;
        if (interaction.user.id !== owner) {
            const denied = new TextDisplayBuilder().setContent(
                [
                    '## ⛔ **Access Denied**',
                    '',
                    `> **${client.user?.username ?? 'Ragnarok'} - Help**`,
                    '> 🚫 **Error:** Only the command executor can interact with this menu!',
                    '',
                    '*Run the command yourself to access the help menu*',
                ].join('\n')
            );
            await interaction.reply({
                components: [new ContainerBuilder().addTextDisplayComponents(denied)],
                flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
            });
            return;
        }
        const category = interaction.values[0]?.replace(/^help-/, '');
        await interaction.update(helpPanel(interaction, client, '', category));
    }
}
