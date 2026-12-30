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
import WOTDModel from '../../mongo/WOTD.js';
import { log } from '../../utils/Console.js';
import { capitalise, RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Fun')
export class WOTD {
    /**
     * Display the Word of the Day
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     */
    @Slash({ description: 'Display the Word of the Day' })
    async wotd(interaction: CommandInteraction): Promise<void> {
        await interaction.deferReply();
        try {
            const dateKey = new Date().toISOString().slice(0, 10);
            let cached = await WOTDModel.findOne({ Date: dateKey });
            log.info(`[WOTD] Cache ${cached ? 'hit' : 'miss'} for ${dateKey}`);
            if (!(cached?.Word && cached.Definition)) {
                const { data } = await axios.get<string>(
                    'https://www.merriam-webster.com/word-of-the-day',
                    {
                        maxContentLength: 2_000_000,
                        responseType: 'text',
                        timeout: 8000,
                    }
                );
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

            const headerText = new TextDisplayBuilder().setContent(
                [
                    '# ✨ Word of the Day',
                    `> **${capitalise(cached.Word)}**`,
                    cached.Syllables ? `> *[ ${cached.Syllables} ]*` : '',
                    cached.Type ? `> *${cached.Type}*` : '',
                ].join('\n')
            );

            const container = new ContainerBuilder().addTextDisplayComponents(headerText);

            if (cached.Definition) {
                const definitionDisplay = new TextDisplayBuilder().setContent(
                    ['## 📘 Definition', '', `>>> *${cached.Definition}*`].join('\n')
                );
                container
                    .addSeparatorComponents((separator) =>
                        separator.setSpacing(SeparatorSpacingSize.Large)
                    )
                    .addTextDisplayComponents(definitionDisplay);
            }

            if (cached.Example) {
                const exampleDisplay = new TextDisplayBuilder().setContent(
                    ['## 📝 Example', '', `>>> ${cached.Example}`].join('\n')
                );
                container
                    .addSeparatorComponents((separator) =>
                        separator.setSpacing(SeparatorSpacingSize.Large)
                    )
                    .addTextDisplayComponents(exampleDisplay);
            }

            container.addSeparatorComponents((separator) =>
                separator.setSpacing(SeparatorSpacingSize.Small)
            );

            const sourceButton = new ButtonBuilder()
                .setLabel('Explore Word of the Day')
                .setStyle(ButtonStyle.Link)
                .setURL('https://www.merriam-webster.com/word-of-the-day');
            container.addActionRowComponents((row) => row.addComponents(sourceButton));

            await interaction.editReply({
                allowedMentions: { parse: [] },
                components: [container],
                flags: MessageFlags.IsComponentsV2,
            });
        } catch (error) {
            log.warn('[WOTD] Could not load the daily word', error);
            await RagnarokComponent(
                interaction,
                'Word of the Day',
                'The daily word is unavailable. Try again later or [read it at Merriam-Webster](https://www.merriam-webster.com/word-of-the-day).'
            );
        }
    }
}
