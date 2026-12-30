import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ButtonBuilder,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    TextDisplayBuilder,
} from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import { isValhallaEnabled } from '../../config/Config.js';
import {
    definitionDisplay,
    dictionaryQuery,
    lookupWord,
    pageSize,
    searchDictionary,
    type WordEntry,
} from '../../utils/games/Dictionary.js';
import { gameError, ValhallaError } from '../../utils/games/Valhalla.js';

type Results = Awaited<ReturnType<typeof searchDictionary>>;

function dictionaryError(error: unknown, exact: boolean) {
    if (error instanceof ValhallaError && error.status === 400) {
        return 'Check your dictionary filters. Only a pattern can include underscores.';
    }
    if (exact && error instanceof ValhallaError && error.status === 404) {
        return 'I couldn’t find that entry. Try a shorter prefix or a pattern like `b__k`.';
    }
    return gameError(error);
}

function payload(container: ContainerBuilder) {
    return {
        allowedMentions: { parse: [] },
        components: [container],
        flags: MessageFlags.IsComponentsV2 as const,
    };
}

function resultsPanel(page: Results, summary: string, entry?: WordEntry, expired = false) {
    const { offset, total, words } = page;
    const container = new ContainerBuilder().addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                '## 📖 Dictionary',
                summary,
                `Matches ${offset + 1} to ${offset + words.length} of ${total.toLocaleString('en')}`,
                '',
                words.map((word) => `\`${word}\``).join('  '),
            ].join('\n')
        )
    );
    if (entry) {
        container
            .addSeparatorComponents((separator) => separator)
            .addTextDisplayComponents(definitionDisplay(entry));
    }
    if (expired) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('Run `/dictionary` to search again.')
        );
        return payload(container);
    }
    container.addActionRowComponents((row) =>
        row.addComponents(
            new StringSelectMenuBuilder()
                .setCustomId(`dict:${offset}:pick`)
                .setPlaceholder('Choose a word to see its definition')
                .addOptions(
                    words.map((word) => ({
                        label: word,
                        value: word,
                        default: entry?.word === word,
                    }))
                )
        )
    );
    if (total > pageSize) {
        const atStart = offset === 0;
        const atEnd = offset + words.length >= total;
        const button = (label: string, disabled: boolean) =>
            new ButtonBuilder()
                .setLabel(label)
                .setCustomId(`dict:${offset}:${label}`)
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled);
        container.addActionRowComponents((row) =>
            row.addComponents(
                button('First', atStart),
                button('Previous', atStart),
                button('Next', atEnd),
                button('Last', atEnd)
            )
        );
    }
    return payload(container);
}

@Discord()
@Category('Fun')
export class Dictionary {
    @Slash({ description: 'Look up a word privately or combine filters to find matching words.' })
    async dictionary(
        @SlashOption({
            description: 'Exact word, including internal hyphens. Use this option on its own.',
            name: 'word',
            type: ApplicationCommandOptionType.String,
            minLength: 1,
            maxLength: 32,
        })
        word: string | undefined,
        @SlashOption({
            description: 'Find words starting with these letters or hyphens',
            name: 'prefix',
            type: ApplicationCommandOptionType.String,
            minLength: 1,
            maxLength: 32,
        })
        prefix: string | undefined,
        @SlashOption({
            description: 'Use _ for each missing letter, as in b__k. Hyphens match literally.',
            name: 'pattern',
            type: ApplicationCommandOptionType.String,
            minLength: 1,
            maxLength: 32,
        })
        pattern: string | undefined,
        @SlashOption({
            description: 'Find words you can build from these tiles. Each letter can be used once.',
            name: 'letters',
            type: ApplicationCommandOptionType.String,
            minLength: 1,
            maxLength: 32,
        })
        letters: string | undefined,
        interaction: CommandInteraction
    ) {
        // The general dictionary is not a curated game list.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!isValhallaEnabled()) {
            await interaction.editReply({
                content: 'The dictionary is unavailable until the bot owner enables Valhalla.',
            });
            return;
        }
        const query = dictionaryQuery.safeParse({
            word: word?.trim().toLowerCase(),
            prefix: prefix?.trim().toLowerCase(),
            pattern: pattern?.trim().toLowerCase(),
            letters: letters?.trim().toLowerCase(),
        });
        if (!query.success) {
            await interaction.editReply({
                content:
                    'Use `word` alone for an exact lookup, or combine `prefix`, `pattern` and `letters`. Use A-Z, internal hyphens in words, and `_` for each unknown letter in a pattern.',
            });
            return;
        }

        const { word: exact, ...filters } = query.data;
        let page: Results;
        try {
            if (exact) {
                const entry = await lookupWord(exact);
                await interaction.editReply(
                    payload(
                        new ContainerBuilder().addTextDisplayComponents(definitionDisplay(entry))
                    )
                );
                return;
            }
            page = await searchDictionary(filters, 0);
        } catch (error) {
            await interaction.editReply({ content: dictionaryError(error, Boolean(exact)) });
            return;
        }
        if (!page.words.length) {
            await interaction.editReply({
                content:
                    'No matching words. Try fewer filters or replace a letter with `_` in your pattern.',
            });
            return;
        }

        const summary =
            [
                filters.prefix && `Prefix \`${filters.prefix}\``,
                filters.pattern && `Pattern \`${filters.pattern}\``,
                filters.letters && `Tiles \`${filters.letters}\``,
            ]
                .filter(Boolean)
                .join(' · ') || 'All words';
        const message = await interaction.editReply(resultsPanel(page, summary));
        const collector = message.createMessageComponentCollector({
            idle: 120_000,
            time: 600_000,
            filter: (component) =>
                component.user.id === interaction.user.id && component.customId.startsWith('dict:'),
        });
        let busy = false;
        let selected: WordEntry | undefined;
        collector.on('collect', async (component) => {
            // Ignore duplicate clicks and selections left over from a previous page.
            if (busy || !component.customId.startsWith(`dict:${page.offset}:`)) {
                await component.deferUpdate().catch(() => null);
                return;
            }
            busy = true;
            try {
                await component.deferUpdate();
                let next = page;
                let entry: WordEntry | undefined;
                if (component.isStringSelectMenu()) {
                    const [value] = component.values;
                    if (!(value && page.words.includes(value))) {
                        return;
                    }
                    entry = await lookupWord(value);
                } else {
                    const last = Math.floor((page.total - 1) / pageSize) * pageSize;
                    const targets = new Map([
                        ['First', 0],
                        ['Previous', page.offset - pageSize],
                        ['Next', page.offset + page.words.length],
                        ['Last', last],
                    ]);
                    const offset = targets.get(component.customId.split(':')[2] ?? '');
                    if (
                        offset === undefined ||
                        offset < 0 ||
                        offset > last ||
                        offset === page.offset
                    ) {
                        return;
                    }
                    next = await searchDictionary(filters, offset);
                    if (!next.words.length) {
                        await component.followUp({
                            content: 'The results changed. Run `/dictionary` again.',
                            flags: MessageFlags.Ephemeral,
                        });
                        return;
                    }
                }
                if (!collector.ended) {
                    await component.editReply(resultsPanel(next, summary, entry));
                    page = next;
                    selected = entry;
                }
            } catch (error) {
                await component
                    .followUp({
                        content: dictionaryError(error, component.isStringSelectMenu()),
                        flags: MessageFlags.Ephemeral,
                        allowedMentions: { parse: [] },
                    })
                    .catch(() => null);
            } finally {
                busy = false;
            }
        });
        collector.on('end', async () => {
            await interaction
                .editReply(resultsPanel(page, summary, selected, true))
                .catch(() => null);
        });
    }
}
