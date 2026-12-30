import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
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
    type GameOptions,
    getGamePack,
    normalizeOptions,
    themeAutocomplete,
    ValhallaError,
} from '../../utils/games/Valhalla.js';
import { fetchAndScrambleWord, scrambleWord } from '../../utils/Util.js';

interface Puzzle {
    answer: string;
    category: string;
    clue?: string;
    letters: string;
}
interface Race {
    cancelled?: boolean;
    puzzle: Puzzle;
    winner?: string;
}

async function draw(options: GameOptions): Promise<Puzzle> {
    try {
        const pack = await getGamePack('scramble', options);
        const round = pack.rounds[0];
        if (round?.mode !== 'scramble') {
            throw new ValhallaError(502);
        }
        return {
            letters: round.prompt.scrambled,
            answer: round.solution.word,
            category: `${pack.theme} · ${round.difficulty}`,
            clue: round.prompt.clue,
        };
    } catch (error) {
        // Only a plain game can be reproduced by the legacy random-word endpoint.
        if (
            options.seed ||
            options.theme ||
            options.difficulty ||
            !(error instanceof ValhallaError && [404, 405, 501].includes(error.status))
        ) {
            throw error;
        }
        const legacy = await fetchAndScrambleWord();
        return {
            letters: legacy.scrambledWord,
            answer: legacy.originalWord,
            category: 'Classic · random word',
        };
    }
}

function render(session: GameSession<Race>, reason?: 'timeout' | 'complete' | 'cancel') {
    const { id, hostId, data, expiresAt } = session;
    const { puzzle, winner } = data;
    const status = winner
        ? `🏆 <@${winner}> solved it!`
        : data.cancelled
          ? 'Cancelled by the host'
          : 'Time’s up';
    const text = [
        `## 🔀 Scramble · ${puzzle.category}`,
        `### \`${[...puzzle.letters.toUpperCase()].join(' ')}\``,
        puzzle.clue,
        reason
            ? status
            : `**${puzzle.letters.length} letters** · Ends <t:${Math.ceil(expiresAt / 1000)}:R>`,
        reason
            ? '-# The host can replay this puzzle for 10 minutes.'
            : `Anyone can answer. First correct guess wins. Shuffle only changes your view.\n-# Host <@${hostId}>`,
    ].filter(Boolean);
    const button = (
        action: string,
        label: string,
        style: ButtonStyle.Primary | ButtonStyle.Secondary
    ) =>
        new ButtonBuilder().setCustomId(`scramble:${id}:${action}`).setLabel(label).setStyle(style);
    const controls = reason
        ? [button('replay', 'Replay', ButtonStyle.Primary)]
        : [
              button('guess', 'Answer', ButtonStyle.Primary),
              button('shuffle', 'Shuffle', ButtonStyle.Secondary),
              button('cancel', 'Cancel', ButtonStyle.Secondary),
          ];
    return new ContainerBuilder()
        .setAccentColor(winner ? 0x22_c5_5e : 0x83_72_e8)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(text.join('\n')))
        .addActionRowComponents((row) => row.addComponents(...controls));
}

@Discord()
@Category('Fun')
export class Scramble {
    private readonly sessions = new GameSessions<Race>();

    @Slash({
        description: 'Race to unscramble a word. Pick a theme or replay a puzzle with a seed.',
    })
    async scramble(
        @SlashOption({
            name: 'theme',
            description: 'Choose a theme or leave blank for a surprise',
            type: ApplicationCommandOptionType.String,
            autocomplete: themeAutocomplete,
        })
        theme: string | undefined,
        @SlashChoice({ name: 'Easy (3 to 5 letters)', value: 'easy' })
        @SlashChoice({ name: 'Medium (6 to 7 letters)', value: 'medium' })
        @SlashChoice({ name: 'Hard (8 to 10 letters)', value: 'hard' })
        @SlashOption({
            name: 'difficulty',
            description: 'Word length, mixed by default',
            type: ApplicationCommandOptionType.String,
        })
        difficulty: string | undefined,
        @SlashOption({
            name: 'seed',
            description: 'Use the same code and settings to repeat a puzzle',
            type: ApplicationCommandOptionType.String,
            minLength: 1,
            maxLength: 48,
        })
        seed: string | undefined,
        interaction: CommandInteraction
    ) {
        await this.sessions.launch(
            interaction,
            async () => ({ puzzle: await draw(normalizeOptions(theme, difficulty, 1, seed)) }),
            180_000,
            render
        );
    }

    @ButtonComponent({ id: /^scramble:[a-f0-9]{16}:(guess|shuffle|cancel|replay)$/ })
    async buttonClicked(interaction: ButtonInteraction) {
        const [, id, action] = interaction.customId.split(':');
        if (!id) {
            return;
        }
        if (action === 'replay') {
            const previous = await this.sessions.replay(interaction, id);
            if (previous) {
                await this.sessions.launch(
                    interaction,
                    () => Promise.resolve({ puzzle: previous.puzzle }),
                    180_000,
                    render
                );
            }
            return;
        }
        const session = await this.sessions.get(interaction, id);
        if (!session) {
            return;
        }
        const { data } = session;
        const notify = (content: string) =>
            interaction.reply({ content, flags: MessageFlags.Ephemeral });
        if (data.cancelled || data.winner) {
            await notify('This game has already ended.');
            return;
        }
        if (action === 'cancel') {
            if (session.hostId !== interaction.user.id) {
                await notify('Only the host can cancel this game.');
                return;
            }
            data.cancelled = true;
            await interaction
                .deferUpdate()
                .catch(() => log.warn('Could not acknowledge Scramble cancellation.'));
            await this.sessions.finish(session, 'cancel');
            return;
        }
        if (action === 'shuffle') {
            const letters = scrambleWord(data.puzzle.answer);
            await notify(
                `Your letters · \`${[...letters.toUpperCase()].join(' ')}\`\nUse **Answer** on the board to submit a guess.`
            );
            return;
        }
        await interaction.showModal(
            new ModalBuilder()
                .setTitle('Scramble')
                .setCustomId(`scramble:${id}:submit`)
                .addLabelComponents(
                    new LabelBuilder()
                        .setLabel(`Unscramble ${data.puzzle.letters.toUpperCase()}`)
                        .setTextInputComponent(
                            new TextInputBuilder()
                                .setCustomId('guess')
                                .setStyle(TextInputStyle.Short)
                                .setPlaceholder(`${data.puzzle.letters.length} letters`)
                                .setMaxLength(24)
                                .setRequired(true)
                        )
                )
        );
    }

    @ModalComponent({ id: /^scramble:[a-f0-9]{16}:submit$/ })
    async handleModalSubmit(interaction: ModalSubmitInteraction) {
        const id = interaction.customId.split(':')[1];
        if (!id) {
            return;
        }
        const session = await this.sessions.get(interaction, id);
        if (!session) {
            return;
        }
        const { data } = session;
        const ended = data.cancelled || data.winner;
        if (
            ended ||
            interaction.fields.getTextInputValue('guess').trim().toLowerCase() !==
                data.puzzle.answer
        ) {
            await interaction.reply({
                content: ended
                    ? 'This game has already ended.'
                    : 'That’s not it. Try another arrangement.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }
        // Claim the round before Discord acknowledges either of two simultaneous submissions.
        data.winner = interaction.user.id;
        await interaction
            .deferUpdate()
            .catch(() => log.warn('Could not acknowledge a Scramble answer.'));
        await this.sessions.finish(session, 'complete');
    }
}
