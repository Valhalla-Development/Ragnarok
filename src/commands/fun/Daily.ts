import { randomBytes } from 'node:crypto';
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
import { ButtonComponent, Discord, ModalComponent, Slash, SlashOption } from 'discordx';
import { isValhallaEnabled } from '../../config/Config.js';
import { DailyDeck, DailyScore } from '../../mongo/DailyGame.js';
import {
    type GamePack,
    gameError,
    getGamePack,
    ValhallaError,
} from '../../utils/games/Valhalla.js';

const rounds = 5;
const decks = new Map<
    string,
    { promise: Promise<GamePack>; timer: ReturnType<typeof setTimeout> }
>();
interface Progress {
    Round: number;
    Score: number;
}
type Control = ButtonInteraction | ModalSubmitInteraction;

function today() {
    return new Date(Date.now()).toISOString().slice(0, 10);
}

function midnight(day: string) {
    return new Date(Date.parse(day) + 86_400_000);
}

// Concurrent players share the draw. Reloading the seed after a restart or
// eviction gives the same five rounds without storing submitted guesses.
function dailyPack(challenge: string, day: string) {
    const cached = decks.get(challenge);
    if (cached) {
        return cached.promise;
    }
    const expires = midnight(day);
    const load = async () => {
        const deck = await DailyDeck.findOneAndUpdate(
            { _id: challenge },
            { $setOnInsert: { Seed: randomBytes(16).toString('hex'), ExpiresAt: expires } },
            { upsert: true, returnDocument: 'after', lean: true }
        );
        if (!deck) {
            throw new Error('Missing daily game');
        }
        return await getGamePack('mixed', { count: rounds, seed: deck.Seed });
    };
    const promise = load();
    if (decks.size >= 500) {
        const oldest = decks.keys().next().value;
        if (oldest) {
            clearTimeout(decks.get(oldest)?.timer);
            decks.delete(oldest);
        }
    }
    const evict = () => {
        if (decks.get(challenge)?.promise === promise) {
            decks.delete(challenge);
        }
    };
    const timer = setTimeout(evict, Math.max(1, expires.getTime() - Date.now())).unref();
    decks.set(challenge, { promise, timer });
    promise.catch(() => {
        clearTimeout(timer);
        evict();
    });
    return promise;
}

function panel(text: string) {
    return new ContainerBuilder()
        .setAccentColor(0xe5_a9_36)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

function payload(container: ContainerBuilder) {
    return {
        allowedMentions: { parse: [] },
        components: [container],
        flags: MessageFlags.IsComponentsV2 as const,
    };
}

function notice(interaction: Control, content: string) {
    return interaction.reply({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
    });
}

function render(
    challenge: string,
    userId: string,
    day: string,
    progress: Progress,
    pack?: GamePack,
    feedback = ''
) {
    const { Round: turn, Score: points } = progress;
    const prefix = `daily:${challenge}:${userId}:${turn}:`;
    const button = (
        action: string,
        label: string,
        style: ButtonStyle.Primary | ButtonStyle.Secondary = ButtonStyle.Primary
    ) =>
        new ButtonBuilder()
            .setCustomId(prefix + action)
            .setStyle(style)
            .setLabel(label);
    const current = pack?.rounds[turn];
    const deadline = `Resets <t:${midnight(day).getTime() / 1000}:R> at midnight UTC`;
    const header = `## ☀️ Daily Challenge · ${day}`;
    if (turn === rounds) {
        return payload(
            panel(
                [
                    header,
                    feedback,
                    `### ${points === rounds ? 'Perfect round!' : 'Challenge complete'} · ${points}/${rounds}`,
                    'Your score is in today’s server standings.',
                    deadline,
                ]
                    .filter(Boolean)
                    .join('\n')
            ).addActionRowComponents((row) =>
                row.addComponents(button('scores', 'Server standings'))
            )
        );
    }
    if (!(current && pack)) {
        throw new Error('Missing challenge round');
    }
    const container = panel(
        [
            header,
            `**${pack.theme} · ${current.difficulty}**  ·  Round ${turn + 1}/${rounds}  ·  ${points} pts`,
            feedback,
            `\n**${current.prompt.clue}**`,
            current.mode === 'scramble'
                ? `Unscramble  \`${[...current.prompt.scrambled.toUpperCase()].join(' ')}\``
                : 'Choose one answer.',
            'One guess per clue. Pass for zero points. Pause to save your place.',
            `-# ${deadline}`,
        ]
            .filter(Boolean)
            .join('\n')
    );
    if (current.mode === 'quiz') {
        const choices = current.prompt.choices.map((word, i) =>
            button(String(i + 1), `${'ABCD'[i]} · ${word}`)
        );
        container
            .addActionRowComponents((row) => row.addComponents(...choices.slice(0, 2)))
            .addActionRowComponents((row) => row.addComponents(...choices.slice(2)));
    }
    return payload(
        container.addActionRowComponents((row) =>
            row.addComponents(
                ...(current.mode === 'scramble'
                    ? [button(`answer-${current.prompt.scrambled}`, 'Answer')]
                    : []),
                button('pass', 'Pass', ButtonStyle.Secondary),
                button('pause', 'Pause', ButtonStyle.Secondary)
            )
        )
    );
}

async function standings(challenge: string, day: string) {
    const scores = await DailyScore.find(
        { Challenge: challenge, Round: rounds },
        { UserId: 1, Score: 1 }
    )
        .sort({ Score: -1, FinishedAt: 1, UserId: 1 })
        .limit(10)
        .lean();
    const lines = scores.map(
        (score, i) => `**${i + 1}.** <@${score.UserId}> · ${score.Score}/${rounds}`
    );
    return payload(
        panel(
            [
                `## 🏆 Server standings · ${day} UTC`,
                ...(lines.length ? lines : ['No completed challenges yet.']),
                '-# Top 10 finishers · Earlier finishes break ties. Run /daily to play.',
            ].join('\n')
        )
    );
}

const expired = 'This challenge has ended. Use `/daily` for today’s clues.';
const changed = 'That round has already closed. Run `/daily` to resume your saved game.';

@Discord()
@Category('Fun')
export class Daily {
    @Slash({ description: 'Play five private word challenges or see today’s server standings.' })
    async daily(
        @SlashOption({
            name: 'standings',
            description: 'Show today’s top 10 finishers instead of playing',
            type: ApplicationCommandOptionType.Boolean,
        })
        scores: boolean | undefined,
        interaction: CommandInteraction
    ) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const day = today();
        const challenge = `${interaction.guildId}:${day}`;
        const userId = interaction.user.id;
        if (!interaction.guildId) {
            await interaction.editReply({ content: 'Play this challenge in a server.' });
            return;
        }
        if (scores) {
            await interaction.editReply(await standings(challenge, day));
            return;
        }
        if (!isValhallaEnabled()) {
            await interaction.editReply({ content: gameError(new ValhallaError(401)) });
            return;
        }
        const _id = `${challenge}:${userId}`;
        const saved = await DailyScore.findById(_id).lean();
        if (saved?.Round === rounds) {
            await interaction.editReply(render(challenge, userId, day, saved));
            return;
        }
        const pack = await dailyPack(challenge, day).catch((error: unknown) => {
            if (error instanceof ValhallaError) {
                return error;
            }
            throw error;
        });
        if (pack instanceof ValhallaError || day !== today()) {
            await interaction.editReply({ content: day === today() ? gameError(pack) : expired });
            return;
        }
        const progress =
            saved ??
            (await DailyScore.findOneAndUpdate(
                { _id },
                {
                    $setOnInsert: {
                        Challenge: challenge,
                        UserId: userId,
                        ExpiresAt: midnight(day),
                        Round: 0,
                        Score: 0,
                    },
                },
                { upsert: true, returnDocument: 'after', lean: true }
            ));
        if (!progress || day !== today()) {
            await interaction.editReply({ content: expired });
            return;
        }
        await interaction.editReply(render(challenge, userId, day, progress, pack));
    }

    @ButtonComponent({
        id: /^daily:\d+:\d{4}-\d{2}-\d{2}:\d+:[0-5]:(?:answer-[a-z]{3,10}|pause|pass|scores|[1-4])$/,
    })
    async button(interaction: ButtonInteraction) {
        await this.play(interaction);
    }

    @ModalComponent({ id: /^daily:\d+:\d{4}-\d{2}-\d{2}:\d+:[0-4]:submit$/ })
    async submit(interaction: ModalSubmitInteraction) {
        await this.play(interaction);
    }

    private async play(interaction: Control) {
        const [, guildId, day, userId, index, action] = interaction.customId.split(':');
        if (
            !(guildId && userId) ||
            guildId !== interaction.guildId ||
            userId !== interaction.user.id
        ) {
            await notice(interaction, 'Run `/daily` to play your own challenge.');
            return;
        }
        if (!day || day !== today()) {
            await notice(interaction, expired);
            return;
        }
        const challenge = `${guildId}:${day}`;
        const turn = Number(index);
        if (action?.startsWith('answer-') && interaction.isButton()) {
            await interaction.showModal(
                new ModalBuilder()
                    .setTitle('Daily Challenge')
                    .setCustomId(`daily:${challenge}:${userId}:${turn}:submit`)
                    .addLabelComponents(
                        new LabelBuilder()
                            .setLabel(`Unscramble ${action.slice(7).toUpperCase()}`)
                            .setDescription('One guess. Submit the unscrambled word.')
                            .setTextInputComponent(
                                new TextInputBuilder()
                                    .setCustomId('guess')
                                    .setStyle(TextInputStyle.Short)
                                    .setRequired(true)
                                    .setMinLength(3)
                                    .setMaxLength(10)
                            )
                    )
            );
            return;
        }
        const guess = interaction.isModalSubmit()
            ? interaction.fields.getTextInputValue('guess').trim().toLowerCase()
            : undefined;
        if (guess !== undefined && !/^[a-z]{3,10}$/.test(guess)) {
            await notice(interaction, 'Enter 3 to 10 letters. This guess did not count.');
            return;
        }
        await interaction.deferUpdate();
        if (action === 'scores') {
            await interaction.editReply(await standings(challenge, day));
            return;
        }
        if (action === 'pause') {
            await interaction.editReply(
                payload(
                    panel(
                        '## Game paused\nRun `/daily` before midnight UTC to resume. Your progress is saved.'
                    )
                )
            );
            return;
        }
        const warn = (content: string) =>
            interaction.followUp({ content, flags: MessageFlags.Ephemeral });
        if (!isValhallaEnabled()) {
            await warn(gameError(new ValhallaError(401)));
            return;
        }
        let pack: GamePack;
        try {
            pack = await dailyPack(challenge, day);
        } catch (error) {
            if (!(error instanceof ValhallaError)) {
                throw error;
            }
            await warn(gameError(error));
            return;
        }
        const round = pack.rounds[turn];
        if (!round || today() !== day) {
            await warn(expired);
            return;
        }
        const passed = action === 'pass';
        if (
            !passed &&
            (round.mode === 'scramble' ? guess === undefined : !/^[1-4]$/.test(action ?? ''))
        ) {
            await warn(changed);
            return;
        }
        const correct =
            !passed &&
            (round.mode === 'scramble'
                ? guess === round.solution.word
                : Number(action) === round.solution.choice);
        // Multiple open panels or double clicks can advance this exact turn only once.
        const progress = await DailyScore.findOneAndUpdate(
            {
                _id: `${challenge}:${userId}`,
                Round: turn,
                ExpiresAt: { $gt: new Date(Date.now()) },
            },
            {
                $inc: { Round: 1, Score: correct ? 1 : 0 },
                ...(turn === rounds - 1 ? { $set: { FinishedAt: new Date(Date.now()) } } : {}),
            },
            { returnDocument: 'after', lean: true }
        );
        if (!progress) {
            await warn(changed);
            return;
        }
        const feedback = passed
            ? 'Passed · 0 points'
            : correct
              ? '✅ Correct · +1 point'
              : 'Incorrect · 0 points';
        await interaction.editReply(render(challenge, userId, day, progress, pack, feedback));
    }
}
