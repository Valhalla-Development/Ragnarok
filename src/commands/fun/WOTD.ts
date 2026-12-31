import { Category } from '@discordx/utilities';
import axios from 'axios';
import { load } from 'cheerio';
import {
    ButtonBuilder,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import { Discord, Slash } from 'discordx';
import { isValhallaEnabled } from '../../config/Config.js';
import WOTDModel from '../../mongo/WOTD.js';
import { log } from '../../utils/Console.js';
import { addWordDetails, dailyWord, type WordEntry } from '../../utils/games/Dictionary.js';
import { gameError, ValhallaError } from '../../utils/games/Valhalla.js';
import { RagnarokComponent } from '../../utils/Util.js';

const wordOfTheDay = 'https://www.merriam-webster.com/word-of-the-day';

function dailyCard(entry: WordEntry, source: string, url: string, example?: string) {
    const card = addWordDetails(new ContainerBuilder(), '# ✨ Word of the Day', entry, example)
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${source}`))
        .addActionRowComponents((row) =>
            row.addComponents(
                new ButtonBuilder()
                    .setLabel('Explore Word of the Day')
                    .setStyle(ButtonStyle.Link)
                    .setURL(url)
            )
        );
    return {
        allowedMentions: { parse: [] },
        components: [card],
        flags: MessageFlags.IsComponentsV2 as const,
    };
}

@Discord()
@Category('Fun')
export class WOTD {
    /**
     * Display the Word of the Day
     * @param interaction - The command interaction.
     */
    @Slash({ description: 'See today’s word and definition privately.' })
    async wotd(interaction: CommandInteraction): Promise<void> {
        // Valhalla's general dictionary includes mature topics.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const dateKey = new Date().toISOString().slice(0, 10);
        if (isValhallaEnabled()) {
            let daily: Awaited<ReturnType<typeof dailyWord>> | undefined;
            try {
                daily = await dailyWord(dateKey);
            } catch (error) {
                if (error instanceof ValhallaError && [401, 403, 429].includes(error.status)) {
                    await interaction.editReply({ content: gameError(error) });
                    return;
                }
                log.warn('[WOTD] Valhalla daily word unavailable. Trying Merriam-Webster.');
            }
            if (daily) {
                const reset = Math.floor(Date.parse(daily.resetAt) / 1000);
                // Merriam-Webster's own daily selection may be a different word.
                await interaction.editReply(
                    dailyCard(
                        daily.entry,
                        `Valhalla · ${daily.date} UTC · Next word <t:${reset}:R> at midnight UTC.`,
                        `https://www.merriam-webster.com/dictionary/${encodeURIComponent(daily.entry.word)}`
                    )
                );
                return;
            }
        }

        // Keep the legacy source available without a key and on older API versions.
        try {
            let cached = await WOTDModel.findOne({ Date: dateKey });
            log.info(`[WOTD] Cache ${cached ? 'hit' : 'miss'} for ${dateKey}`);
            if (!(cached?.Word && cached.Definition)) {
                const { data } = await axios.get<string>(wordOfTheDay, {
                    maxContentLength: 2_000_000,
                    responseType: 'text',
                    timeout: 8000,
                });
                const $ = load(data);
                const word = $('.word-and-pronunciation .word-header-txt').first().text().trim();
                const paragraphs = $('.wod-definition-container').first().find('p');
                const definition = paragraphs.eq(0).text().trim();
                const example = paragraphs
                    .eq(1)
                    .text()
                    .trim()
                    .replace(/^\/\/\s*/, '');
                // An error page or markup change must not poison today's cache.
                if (!(word && definition) || word.length > 100) {
                    throw new Error('Missing word or definition');
                }
                cached = await WOTDModel.findOneAndUpdate(
                    { Date: dateKey },
                    {
                        $set: {
                            Definition: definition.slice(0, 1600),
                            Example: example.slice(0, 1600),
                            FetchedAt: new Date(),
                            Syllables: $('.word-syllables').first().text().trim().slice(0, 120),
                            Type: $('.main-attr').first().text().trim().slice(0, 120),
                            Word: word,
                        },
                    },
                    { returnDocument: 'after', upsert: true }
                );
            }
            if (!cached) {
                throw new Error('Unable to load Word of the Day.');
            }

            await interaction.editReply(
                dailyCard(
                    {
                        word: cached.Word,
                        pronunciation: cached.Syllables ?? '',
                        partOfSpeech: cached.Type ?? '',
                        definition: [cached.Definition],
                    },
                    'Merriam-Webster',
                    wordOfTheDay,
                    cached.Example
                )
            );
        } catch {
            log.warn('[WOTD] Could not load the daily word');
            await RagnarokComponent(
                interaction,
                'Word of the Day',
                'The daily word is unavailable. Try again later or [read it at Merriam-Webster](https://www.merriam-webster.com/word-of-the-day).'
            );
        }
    }
}
