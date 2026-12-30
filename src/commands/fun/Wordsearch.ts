import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    codeBlock,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    type ModalSubmitInteraction,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import {
    ButtonComponent,
    Discord,
    ModalComponent,
    Slash,
    SlashChoice,
    SlashOption,
} from 'discordx';
import { log } from '../../utils/Console.js';
import { type GameSession, GameSessions } from '../../utils/games/Sessions.js';
import {
    type GameGrid,
    getGameGrid,
    normalizeOptions,
    themeAutocomplete,
} from '../../utils/games/Valhalla.js';

const duration = 5 * 60_000;
const columns = 'ABCDEFGHIJ';

interface Search {
    difficulty?: string;
    found: Map<number, string>;
    grid: GameGrid;
    result?: 'complete' | 'cancel';
}

function board(grid: GameGrid) {
    // Spaces keep the grid legible on mobile and prevent whole answers from being searchable.
    return codeBlock(
        [
            `   ${[...columns].join(' ')}`,
            ...grid.prompt.rows.map(
                (row, i) => `${String(i + 1).padStart(2)} ${[...row].join(' ')}`
            ),
        ].join('\n')
    );
}

function cell(point: { column: number; row: number }) {
    return `${columns[point.column - 1]}${point.row}`;
}

// A failed Discord acknowledgement must not strand a reserved point or a terminal result.
async function acknowledge(interaction: ButtonInteraction | ModalSubmitInteraction) {
    await interaction
        .deferUpdate()
        .catch(() => log.warn('Could not acknowledge a Word Search interaction.'));
}

function matchGuess(grid: GameGrid, input: string) {
    const guess = input.trim().toUpperCase();
    const pair = /^([A-J](?:10|[1-9]))(?:\s*(?:-|→|:|,|TO)\s*|\s+)([A-J](?:10|[1-9]))$/.exec(guess);
    return grid.solution.placements.findIndex(({ start, end, word }) =>
        pair
            ? (pair[1] === cell(start) && pair[2] === cell(end)) ||
              (pair[2] === cell(start) && pair[1] === cell(end))
            : guess === word.toUpperCase()
    );
}

function render(session: GameSession<Search>, reason?: 'timeout' | 'cancel' | 'complete') {
    const { id, data, expiresAt, hostId } = session;
    const { grid, found } = data;
    const ended = data.result ?? reason;
    const total = grid.prompt.clues.length;
    const theme = grid.theme.charAt(0).toUpperCase() + grid.theme.slice(1);
    const status =
        ended === 'complete'
            ? '🎉 All words found!'
            : ended === 'timeout'
              ? "Time's up"
              : ended === 'cancel'
                ? 'Cancelled by the host'
                : `Ends <t:${Math.ceil(expiresAt / 1000)}:R>`;
    const progress = '●'.repeat(found.size) + '○'.repeat(total - found.size);
    const scores = new Map<string, number>();
    for (const userId of found.values()) {
        scores.set(userId, (scores.get(userId) ?? 0) + 1);
    }
    const scoreboard = [...scores]
        .sort((a, b) => b[1] - a[1])
        .map(([userId, score]) => `<@${userId}> **${score}**`)
        .join('  ·  ');
    const clues = grid.prompt.clues.map(({ clue, length }, index) => {
        const solver = found.get(index);
        const label = `**${index + 1}**`;
        if (ended) {
            return `${label}  ${clue}  ·  ${solver ? `<@${solver}>` : 'Missed'}`;
        }
        return solver ? `${label}  ✅ Found by <@${solver}>` : `${label}  \`${length}\`  ${clue}`;
    });
    const panel = new ContainerBuilder()
        .setAccentColor(ended === 'complete' ? 0x22_c5_5e : ended ? 0x64_74_8b : 0x0d_94_88)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## 🔎 Word Search · ${theme}\n${progress}  **${found.size}/${total}** found  ·  ${status}\n${board(grid)}`
            )
        )
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `### ${ended ? 'Team recap' : 'Clues · word length'}\n${clues.join('\n')}`
            )
        )
        .addSeparatorComponents((separator) => separator)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    scoreboard ? `**Team scores**  ${scoreboard}` : '',
                    ended
                        ? `-# ${data.difficulty ?? 'Mixed difficulty'} · Host can replay for 10 minutes.`
                        : 'Anyone can play. Look in all eight directions, including diagonals. Enter a word or its two end cells.',
                    `-# Host <@${hostId}>`,
                ]
                    .filter(Boolean)
                    .join('\n')
            )
        );
    if (ended) {
        return panel.addActionRowComponents((row) =>
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId(`wordsearch:replay:${id}`)
                    .setStyle(ButtonStyle.Primary)
                    .setLabel('Replay')
            )
        );
    }
    return panel.addActionRowComponents((row) =>
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`wordsearch:answer:${id}`)
                .setLabel('Answer')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`wordsearch:cancel:${id}`)
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary)
        )
    );
}

@Discord()
@Category('Fun')
export class Wordsearch {
    private readonly sessions = new GameSessions<Search>();

    @Slash({
        description: 'Work together to find hidden words in a 10 × 10 grid in five minutes.',
    })
    async wordsearch(
        @SlashOption({
            autocomplete: themeAutocomplete,
            description: 'Choose a theme or leave blank for a surprise',
            name: 'theme',
            type: ApplicationCommandOptionType.String,
        })
        theme: string | undefined,
        @SlashChoice({ name: 'Easy (3 to 5 letters)', value: 'easy' })
        @SlashChoice({ name: 'Medium (6 to 7 letters)', value: 'medium' })
        @SlashChoice({ name: 'Hard (8 to 10 letters)', value: 'hard' })
        @SlashOption({
            description: 'Word length, mixed by default',
            name: 'difficulty',
            type: ApplicationCommandOptionType.String,
        })
        difficulty: string | undefined,
        @SlashOption({
            description: 'How many words to find, five by default',
            name: 'count',
            type: ApplicationCommandOptionType.Integer,
            minValue: 1,
            maxValue: 5,
        })
        count: number | undefined,
        @SlashOption({
            description: 'Optional replay code from a previous game',
            name: 'seed',
            type: ApplicationCommandOptionType.String,
            minLength: 1,
            maxLength: 48,
        })
        seed: string | undefined,
        interaction: CommandInteraction
    ) {
        await this.sessions.launch(
            interaction,
            async () => {
                const options = normalizeOptions(theme, difficulty, count, seed);
                const grid = await getGameGrid(options);
                return { difficulty: options.difficulty, grid, found: new Map() };
            },
            duration,
            render
        );
    }

    @ButtonComponent({ id: /^wordsearch:(answer|cancel|replay):[a-f0-9]{16}$/ })
    async button(interaction: ButtonInteraction) {
        const [, action, id] = interaction.customId.split(':');
        if (!id) {
            return;
        }
        if (action === 'replay') {
            const previous = await this.sessions.replay(interaction, id);
            if (previous) {
                await this.sessions.launch(
                    interaction,
                    async () => ({
                        difficulty: previous.difficulty,
                        grid: previous.grid,
                        found: new Map(),
                    }),
                    duration,
                    render
                );
            }
            return;
        }

        const game = await this.sessions.get(interaction, id);
        if (!game) {
            return;
        }
        if (game.data.result) {
            await interaction.reply({
                content: 'This game has ended.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }
        if (action === 'cancel') {
            if (interaction.user.id !== game.hostId) {
                await interaction.reply({
                    content: 'Only the host can cancel this game.',
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            game.data.result = 'cancel';
            await acknowledge(interaction);
            await this.sessions.finish(game, 'cancel');
            return;
        }

        // Keep the grid in view while the mobile keyboard is open.
        await interaction.showModal(
            new ModalBuilder()
                .setCustomId(`wordsearch:guess:${id}`)
                .setTitle('Word Search')
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(board(game.data.grid))
                )
                .addLabelComponents(
                    new LabelBuilder()
                        .setLabel('Word or two end cells')
                        .setDescription(
                            'Use columns A to J and rows 1 to 10. Either direction works.'
                        )
                        .setTextInputComponent(
                            new TextInputBuilder()
                                .setCustomId('guess')
                                .setStyle(TextInputStyle.Short)
                                .setPlaceholder('Type a word or A2-D5')
                                .setMaxLength(32)
                                .setRequired(true)
                        )
                )
        );
    }

    @ModalComponent({ id: /^wordsearch:guess:[a-f0-9]{16}$/ })
    async guess(interaction: ModalSubmitInteraction) {
        const id = interaction.customId.split(':')[2];
        if (!id) {
            return;
        }
        const game = await this.sessions.get(interaction, id);
        if (!game) {
            return;
        }
        const { data } = game;
        const index = matchGuess(data.grid, interaction.fields.getTextInputValue('guess'));
        if (data.result || index < 0 || data.found.has(index)) {
            const content = data.result
                ? 'This game has ended.'
                : index < 0
                  ? 'No match. Try a clue answer or two end cells like `A2-D5`.'
                  : `Clue ${index + 1} is already solved. Try another one!`;
            await interaction.reply({ content, flags: MessageFlags.Ephemeral });
            return;
        }

        // Reserve both the point and the final result before another player can submit.
        data.found.set(index, interaction.user.id);
        const complete = data.found.size === data.grid.prompt.clues.length;
        if (complete) {
            data.result = 'complete';
        }
        await acknowledge(interaction);
        if (complete) {
            await this.sessions.finish(game, 'complete');
        } else if (!data.result) {
            await this.sessions.refresh(game);
        }
    }
}
