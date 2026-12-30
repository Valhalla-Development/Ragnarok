import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    AttachmentBuilder,
    ChannelType,
    type CommandInteraction,
    ContainerBuilder,
    type Message,
    MessageFlags,
    PermissionsBitField,
    SeparatorSpacingSize,
    TextDisplayBuilder,
    type ThreadChannel,
} from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import { isValhallaEnabled } from '../../config/Config.js';
import { log } from '../../utils/Console.js';
import { gameError, hangmanImage, ValhallaError } from '../../utils/games/Valhalla.js';
import {
    deletableCheck,
    getRandomWord,
    messageDelete,
    RagnarokComponent,
} from '../../utils/Util.js';

const cooldownSeconds = 1;

@Discord()
@Category('Fun')
export class Hangman {
    @Slash({ description: 'Test your word-guessing skills in a thrilling game of Hangman' })
    async hangman(
        @SlashOption({
            name: 'length',
            type: ApplicationCommandOptionType.Integer,
            minValue: 2,
            maxValue: 20,
            description: 'Word length from 2 to 20, or leave blank for any length',
        })
        length: number | undefined,
        interaction: CommandInteraction
    ) {
        if (!interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
            await RagnarokComponent(
                interaction,
                'Info',
                'Start this game in a server text channel.',
                true
            );
            return;
        }

        if (
            !interaction.guild?.members.me
                ?.permissionsIn(interaction.channel)
                .has([
                    PermissionsBitField.Flags.CreatePublicThreads,
                    PermissionsBitField.Flags.SendMessagesInThreads,
                    PermissionsBitField.Flags.AttachFiles,
                ])
        ) {
            await RagnarokComponent(
                interaction,
                'Error',
                'I need Create Public Threads, Send Messages in Threads and Attach Files to play Hangman.',
                true
            );
            return;
        }

        if (!isValhallaEnabled()) {
            await RagnarokComponent(
                interaction,
                'Disabled',
                'Hangman is currently disabled (missing `VALHALLA_API_KEY`).',
                true
            );
            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        let word: string | null;
        try {
            word = await getRandomWord(length);
        } catch (error) {
            if (!(length && error instanceof ValhallaError && [400, 404].includes(error.status))) {
                await RagnarokComponent(interaction, 'Hangman', gameError(error), true);
                return;
            }
            word = null;
        }
        if (!word) {
            await RagnarokComponent(
                interaction,
                'Hangman',
                'No word of that length is available. Try another length or leave it blank.',
                true
            );
            return;
        }

        const gameState = {
            guessed: '',
            hangmanState: 0,
            showWord: false,
            word: word.toLowerCase(),
        };

        const buildThreadNotice = (title: string, lines: string[]) =>
            new ContainerBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## 🪓 ${title}`))
                .addSeparatorComponents((s) => s.setSpacing(SeparatorSpacingSize.Small))
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

        async function updateGameImage(channel: ThreadChannel, messageToUpdate?: Message) {
            try {
                const image = await hangmanImage({ ...gameState });
                const letters = [...gameState.word].map((letter) =>
                    gameState.showWord || gameState.guessed.includes(letter) ? letter : 'blank'
                );
                const attachment = new AttachmentBuilder(image, {
                    name: image[0] === 0x89 ? 'Hangman.png' : 'Hangman.jpg',
                    description: `Hangman. ${gameState.hangmanState} of 10 misses. ${letters.join(', ')}. Guessed letters: ${gameState.guessed.split('').join(', ') || 'none'}.`,
                });

                if (messageToUpdate) {
                    return await messageToUpdate.edit({ attachments: [], files: [attachment] });
                }
                return await channel.send({ files: [attachment] });
            } catch (error) {
                await channel.send({
                    components: [
                        buildThreadNotice('Error', [
                            '❌ I could not generate the Hangman board right now.',
                            error instanceof ValhallaError
                                ? gameError(error)
                                : 'Please try again in a moment.',
                        ]),
                    ],
                    flags: MessageFlags.IsComponentsV2,
                });
            }
        }

        // Create thread
        const thread = await interaction.channel.threads.create({
            autoArchiveDuration: 60,
            name: `Hangman - @${interaction.user.username}`,
            reason: `Hangman game started by ${interaction.user.username}`,
        });

        await interaction.editReply({
            content: `Play Hangman in ${thread}. Guess a letter or the whole word within 30 seconds. Type !stop to end the game.`,
        });
        const gameMessage = await updateGameImage(thread);
        if (!gameMessage) {
            await thread.setArchived(true).catch(() => null);
            return;
        }

        let nextGuess = 0;
        const letterPattern = /^[a-zA-Z]$/;
        const filter = (m: Message) => !m.author.bot;
        const collector = thread.createMessageCollector({ filter, time: 30_000 });
        async function handleGuess(m: Message) {
            if (m.author.id !== interaction.user.id) {
                await m
                    .reply({
                        allowedMentions: { repliedUser: false },
                        components: [
                            buildThreadNotice('Not your game', [
                                `Only ${interaction.member} can play this Hangman game.`,
                            ]),
                        ],
                        flags: MessageFlags.IsComponentsV2,
                    })
                    .then((ms) => deletableCheck(ms, 2500));
                await messageDelete(m, 0);
                return;
            }

            if (m.content.trim().toLowerCase() === '!stop') {
                collector.stop('cancel');
                return;
            }
            collector.resetTimer();

            const remainingCooldown = nextGuess - Date.now();
            if (remainingCooldown > 0) {
                const remainingSeconds = Math.ceil(remainingCooldown / 1000);
                await m
                    .reply({
                        components: [
                            buildThreadNotice('Slow down', [
                                `Please wait **${remainingSeconds}s** before guessing again.`,
                            ]),
                        ],
                        flags: MessageFlags.IsComponentsV2,
                    })
                    .then((ms) => deletableCheck(ms, 2500));
                await messageDelete(m, 2500);
                return;
            }

            nextGuess = Date.now() + cooldownSeconds * 1000;

            if (m.content.length > 1) {
                if (m.content.length === gameState.word.length) {
                    if (m.content.toLowerCase() === gameState.word.toLowerCase()) {
                        // Word is fully guessed
                        gameState.guessed = gameState.word;
                        gameState.showWord = true;
                        await updateGameImage(thread, gameMessage);
                        await thread.send({
                            components: [
                                buildThreadNotice('Winner', [
                                    `✅ ${interaction.member} solved the word!`,
                                    `**Answer:** \`${gameState.word}\``,
                                ]),
                            ],
                            flags: MessageFlags.IsComponentsV2,
                        });
                        collector.stop();
                        return;
                    }
                    // entered full word, wrong answer
                    await m
                        .reply({
                            components: [
                                buildThreadNotice('Incorrect', ['❌ Wrong word. Try again.']),
                            ],
                            flags: MessageFlags.IsComponentsV2,
                        })
                        .then((ms) => deletableCheck(ms, 2500));
                    await messageDelete(m, 2500);
                    return;
                }
                await m
                    .reply({
                        components: [
                            buildThreadNotice('Invalid input', [
                                'Please guess **one letter** at a time.',
                                `Or guess the **full word** (${gameState.word.length} letters).`,
                            ]),
                        ],
                        flags: MessageFlags.IsComponentsV2,
                    })
                    .then((ms) => deletableCheck(ms, 2500));
                await messageDelete(m, 2500);
                return;
            }

            if (!letterPattern.test(m.content)) {
                await messageDelete(m, 0);
                return;
            }

            const letter = m.content.toLowerCase();
            if (gameState.guessed.includes(letter)) {
                await m
                    .reply({
                        components: [
                            buildThreadNotice('Already guessed', [
                                `You've already guessed \`${letter}\`. Try a different letter.`,
                            ]),
                        ],
                        flags: MessageFlags.IsComponentsV2,
                    })
                    .then((ms) => deletableCheck(ms, 2500));
                await messageDelete(m, 2500);
                return;
            }
            if (!gameState.word.includes(letter)) {
                gameState.hangmanState += 1;

                if (gameState.hangmanState >= 10) {
                    // Game has ended
                    gameState.showWord = true;
                    await thread.send({
                        components: [
                            buildThreadNotice('Game over', [
                                '❌ No attempts left.',
                                `**Answer:** \`${gameState.word}\``,
                            ]),
                        ],
                        flags: MessageFlags.IsComponentsV2,
                    });
                    await updateGameImage(thread, gameMessage);
                    collector.stop();
                    await messageDelete(m, 0);
                    return;
                }
            }

            gameState.guessed += letter;
            gameState.showWord = [...gameState.word].every((char) =>
                gameState.guessed.includes(char)
            );
            await updateGameImage(thread, gameMessage);
            if (gameState.showWord) {
                await thread.send({
                    components: [
                        buildThreadNotice('Winner', [
                            `✅ ${interaction.member} solved the word!`,
                            `**Answer:** \`${gameState.word}\``,
                        ]),
                    ],
                    flags: MessageFlags.IsComponentsV2,
                });
                collector.stop();
            }
            await messageDelete(m, 0);
        }

        // A slow board update must not overwrite a later guess or announce a second winner.
        let processing = false;
        collector.on('collect', async (m) => {
            if (processing && m.author.id === interaction.user.id) {
                await m.react('⌛').catch(() => null);
                return;
            }
            const player = m.author.id === interaction.user.id;
            if (player) {
                processing = true;
            }
            try {
                await handleGuess(m);
            } catch (error) {
                log.warn('Could not process a Hangman guess', error);
            } finally {
                if (player) {
                    processing = false;
                }
            }
        });

        collector.on('end', async (_, reason) => {
            try {
                if (reason === 'cancel') {
                    await thread.send({ content: 'Hangman ended by the player.' });
                }
                if (reason === 'time') {
                    gameState.hangmanState = 10;
                    gameState.showWord = true;
                    await updateGameImage(thread, gameMessage);
                    await thread.send({
                        components: [
                            buildThreadNotice('Time is up', [
                                '⏱️ You ran out of time.',
                                `**Answer:** \`${gameState.word}\``,
                            ]),
                        ],
                        flags: MessageFlags.IsComponentsV2,
                    });
                }
            } catch (error) {
                log.warn('Could not post the Hangman result', error);
            }
            await thread.setLocked(true).catch(() => null);
            await thread.setArchived(true).catch(() => null);
        });
    }
}
