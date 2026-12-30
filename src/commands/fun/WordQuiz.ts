import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    TextDisplayBuilder,
} from 'discord.js';
import { ButtonComponent, Discord, Slash, SlashChoice, SlashOption } from 'discordx';
import { log } from '../../utils/Console.js';
import { type GameSession, GameSessions } from '../../utils/games/Sessions.js';
import {
    type GamePack,
    getGamePack,
    normalizeOptions,
    themeAutocomplete,
} from '../../utils/games/Valhalla.js';

const roundMs = 25_000;
const letters = ['A', 'B', 'C', 'D'];

interface Quiz {
    closesAt: number;
    difficulty?: string;
    guesses: Set<string>;
    moving: boolean;
    pack: GamePack;
    timer?: ReturnType<typeof setTimeout>;
    // One entry per closed round. A null entry records a timeout.
    winners: (string | null)[];
}

type Match = GameSession<Quiz>;
const sessions = new GameSessions<Quiz>();

function standings(winners: Quiz['winners']) {
    const scores = new Map<string, number>();
    for (const id of winners) {
        if (id) {
            scores.set(id, (scores.get(id) ?? 0) + 1);
        }
    }
    const ranked = [...scores].sort((a, b) => b[1] - a[1]);
    const leaders = ranked.filter(([, points]) => points === ranked[0]?.[1]);
    return {
        leaders: leaders.map(([id]) => `<@${id}>`).join(' and '),
        scores: ranked.map(([id, points]) => `<@${id}> **${points}**`).join('  ·  '),
        tied: leaders.length > 1,
    };
}

function render(session: Match, reason?: 'timeout' | 'cancel' | 'complete'): ContainerBuilder {
    const { data, hostId, id } = session;
    const { pack, winners } = data;
    const { leaders, scores, tied } = standings(winners);
    const board = new ContainerBuilder();
    if (reason) {
        const title =
            reason === 'cancel'
                ? 'Quiz cancelled'
                : reason === 'timeout'
                  ? 'Time’s up'
                  : 'Final score';
        const result = leaders ? `${tied ? 'Tie' : 'Winner'} · ${leaders}` : 'No points scored';
        const recap = winners.map(
            (winner, index) =>
                `**${index + 1}.** ${pack.rounds[index]?.prompt.clue} · ${winner ? `<@${winner}>` : 'Time ran out'}`
        );
        return board
            .setAccentColor(0xe2_ac_42)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        `## 🏁 Word Quiz · ${title}`,
                        reason === 'cancel' ? `Ended by <@${hostId}>` : result,
                        scores,
                        recap.length ? '\n**Round recap**' : '',
                        ...recap,
                        `\n-# ${pack.theme} · ${data.difficulty ?? 'mixed difficulty'} · ${pack.rounds.length} round${pack.rounds.length === 1 ? '' : 's'}`,
                        '-# Host can replay for 10 minutes.',
                    ]
                        .filter(Boolean)
                        .join('\n')
                )
            )
            .addActionRowComponents((row) =>
                row.addComponents(
                    new ButtonBuilder()
                        .setCustomId(`wordquiz:${id}:replay`)
                        .setLabel('Replay quiz')
                        .setStyle(ButtonStyle.Primary)
                )
            );
    }

    const roundNumber = winners.length + 1;
    const round = pack.rounds[winners.length];
    if (round?.mode !== 'quiz') {
        throw new Error('Missing quiz round');
    }
    const prefix = `wordquiz:${id}:${roundNumber}`;
    const answers = round.prompt.choices.map((word, index) =>
        new ButtonBuilder()
            .setCustomId(`${prefix}:${index + 1}`)
            .setStyle(ButtonStyle.Primary)
            .setLabel(`${letters[index]} · ${word}`)
    );

    const previous = winners.at(-1);
    const lastPoint = previous === null ? 'Time ran out' : previous ? `<@${previous}> scored` : '';
    const deadline = Math.min(data.closesAt, session.expiresAt);
    board
        .setAccentColor(0x40_ba_a8)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    `## 🧠 Word Quiz · ${pack.theme}`,
                    `**Round ${roundNumber} of ${pack.rounds.length}** · ${round.difficulty} · Ends <t:${Math.ceil(deadline / 1000)}:R>`,
                    '',
                    `**${round.prompt.clue}**`,
                    '25 seconds. One guess each. First correct answer wins a point.',
                ].join('\n')
            )
        )
        .addActionRowComponents((row) => row.addComponents(...answers.slice(0, 2)))
        .addActionRowComponents((row) => row.addComponents(...answers.slice(2)))
        .addSeparatorComponents((separator) => separator)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    lastPoint && `Round ${roundNumber - 1} · ${lastPoint}`,
                    scores ? `**Score**  ${scores}` : 'No points yet',
                    `-# Host <@${hostId}> · Match ends <t:${Math.ceil(session.expiresAt / 1000)}:R> at the latest`,
                ]
                    .filter(Boolean)
                    .join('\n')
            )
        )
        .addActionRowComponents((row) =>
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId(`${prefix}:cancel`)
                    .setLabel('Cancel quiz')
                    .setStyle(ButtonStyle.Secondary)
            )
        );
    return board;
}

function closeRound(session: Match) {
    clearTimeout(session.data.timer);
    session.data.timer = undefined;
    session.data.guesses.clear();
}

function startClock(session: Match) {
    const { data } = session;
    const round = data.winners.length;
    data.timer = setTimeout(
        async () => {
            if (!sessions.active(session) || data.moving || data.winners.length !== round) {
                return;
            }
            try {
                await advance(session);
            } catch {
                log.warn('Could not advance a timed-out word quiz.');
            }
        },
        Math.max(0, data.closesAt - Date.now())
    ).unref();
}

async function advance(session: Match, winner?: ButtonInteraction) {
    // Reserve the point synchronously. Neither a second click nor a queued timeout
    // can settle this round while Discord acknowledges the winner.
    const { data } = session;
    data.moving = true;
    closeRound(session);
    data.winners.push(winner?.user.id ?? null);
    if (winner) {
        await winner.deferUpdate().catch(() => log.warn('Could not acknowledge a quiz answer.'));
    }
    if (!sessions.active(session)) {
        return;
    }
    if (data.winners.length === data.pack.rounds.length) {
        await sessions.finish(session, 'complete');
        return;
    }
    data.closesAt = Date.now() + roundMs;
    await sessions.refresh(session);
    if (sessions.active(session)) {
        data.moving = false;
        startClock(session);
    }
}

function startQuiz(
    interaction: CommandInteraction | ButtonInteraction,
    load: () => Promise<GamePack>,
    difficulty?: string
) {
    return sessions.launch(
        interaction,
        async () => ({
            pack: await load(),
            difficulty,
            closesAt: Date.now() + roundMs,
            guesses: new Set<string>(),
            moving: false,
            winners: [],
        }),
        150_000,
        render,
        closeRound,
        startClock
    );
}

@Discord()
@Category('Fun')
export class WordQuiz {
    @Slash({ name: 'wordquiz', description: 'Race other players to solve four-choice word clues.' })
    async wordquiz(
        @SlashOption({
            autocomplete: themeAutocomplete,
            description: 'Pick a theme or leave it blank for a surprise',
            name: 'theme',
            type: ApplicationCommandOptionType.String,
        })
        theme: string | undefined,
        @SlashChoice({ name: 'Easy', value: 'easy' })
        @SlashChoice({ name: 'Medium', value: 'medium' })
        @SlashChoice({ name: 'Hard', value: 'hard' })
        @SlashOption({
            description: 'Choose the word length or mix all difficulties',
            name: 'difficulty',
            type: ApplicationCommandOptionType.String,
        })
        difficulty: string | undefined,
        @SlashOption({
            description: 'Play 1 to 5 rounds, default 5',
            name: 'rounds',
            minValue: 1,
            maxValue: 5,
            type: ApplicationCommandOptionType.Integer,
        })
        rounds: number | undefined,
        @SlashOption({
            description: 'Replay code for a previous set with the same settings',
            name: 'seed',
            type: ApplicationCommandOptionType.String,
            maxLength: 48,
        })
        seed: string | undefined,
        interaction: CommandInteraction
    ) {
        await startQuiz(
            interaction,
            () => getGamePack('quiz', normalizeOptions(theme, difficulty, rounds ?? 5, seed)),
            difficulty
        );
    }

    @ButtonComponent({ id: /^wordquiz:[a-f0-9]{16}:(?:replay|[1-5]:(?:[1-4]|cancel))$/ })
    async onQuizButton(interaction: ButtonInteraction) {
        const [, id, round, action] = interaction.customId.split(':');
        if (!id) {
            return;
        }
        if (round === 'replay') {
            const previous = await sessions.replay(interaction, id);
            if (previous) {
                await startQuiz(
                    interaction,
                    () => Promise.resolve(previous.pack),
                    previous.difficulty
                );
            }
            return;
        }

        const session = await sessions.get(interaction, id);
        if (!session) {
            return;
        }
        const { data } = session;
        const notify = (content: string) =>
            interaction.reply({
                content,
                flags: MessageFlags.Ephemeral,
                allowedMentions: { parse: [] },
            });
        const current = data.pack.rounds[data.winners.length];
        if (
            data.moving ||
            Number(round) !== data.winners.length + 1 ||
            current?.mode !== 'quiz' ||
            Date.now() >= data.closesAt
        ) {
            await notify('That round has closed. Use the buttons on the latest clue.');
            return;
        }
        if (action === 'cancel') {
            if (interaction.user.id !== session.hostId) {
                await notify('Only the quiz host can cancel this match.');
                return;
            }
            data.moving = true;
            closeRound(session);
            await interaction
                .deferUpdate()
                .catch(() => log.warn('Could not acknowledge quiz cancellation.'));
            await sessions.finish(session, 'cancel');
            return;
        }
        if (data.guesses.has(interaction.user.id)) {
            await notify('You already guessed on this clue. One try per round.');
            return;
        }
        data.guesses.add(interaction.user.id);
        if (Number(action) !== current.solution.choice) {
            await notify(
                data.winners.length + 1 === data.pack.rounds.length
                    ? 'That’s incorrect. Watch the board for the final score.'
                    : 'That’s incorrect. Try again on the next clue.'
            );
            return;
        }
        await advance(session, interaction);
    }
}
