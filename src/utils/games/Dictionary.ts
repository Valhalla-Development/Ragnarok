import {
    type ContainerBuilder,
    escapeMarkdown,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import { z } from 'zod';
import { capitalise } from '../Util.js';
import { valhallaGet, wordEntrySchema } from './Valhalla.js';

const entrySchema = wordEntrySchema.extend({
    pronunciation: z.string().trim().min(1).max(120),
    partOfSpeech: z.string().trim().min(1).max(120),
    definition: z.array(z.string().trim().min(1)).min(1).max(25),
});
export type WordEntry = z.infer<typeof entrySchema>;
export const pageSize = 20;
const headword = z
    .string()
    .max(32)
    .regex(/^[a-z]+(?:-[a-z]+)*$/);

export const dictionaryQuery = z
    .object({
        word: headword.optional(),
        prefix: z
            .string()
            .regex(/^[a-z-]{1,32}$/)
            .optional(),
        pattern: z
            .string()
            .regex(/^[a-z_-]{1,32}$/)
            .optional(),
        letters: z
            .string()
            .regex(/^[a-z]{1,32}$/)
            .optional(),
    })
    .refine(({ word, prefix, pattern, letters }) => !(word && (prefix || pattern || letters)));

type Search = Omit<z.infer<typeof dictionaryQuery>, 'word'>;

export function searchDictionary(filters: Search, offset: number) {
    const schema = z
        .object({
            offset: z.literal(offset),
            total: z
                .int()
                .min(0)
                .max(10_000 + pageSize),
            words: z.array(headword).max(pageSize),
        })
        .refine(
            ({ words, total }) =>
                new Set(words).size === words.length &&
                words.length === Math.min(pageSize, Math.max(0, total - offset))
        );
    return valhallaGet('/dictionary', schema, { ...filters, limit: pageSize, offset });
}

export function lookupWord(word: string) {
    return valhallaGet(
        `/dictionary/${headword.parse(word)}`,
        entrySchema.refine((entry) => entry.word === word)
    );
}

export function dailyWord(date: string) {
    const nextMidnight = Date.parse(`${date}T00:00:00Z`) + 86_400_000;
    const schema = z.object({
        date: z.literal(date),
        entry: entrySchema,
        resetAt: z.iso.datetime().refine((reset) => Date.parse(reset) === nextMidnight),
    });
    return valhallaGet('/daily', schema, { date });
}

/** Shared by the daily word and the word revealed at the end of a Scramble round. */
export function addWordDetails(
    container: ContainerBuilder,
    heading: string,
    entry: WordEntry,
    example?: string
) {
    // Leave space in Discord's 4,000-character budget for the header and result.
    const bounded = (value: string, limit: number) => {
        const text = escapeMarkdown(value.trim());
        return text.length > limit ? `${text.slice(0, limit - 1).toWellFormed()}…` : text;
    };
    const header = [
        heading,
        `> **${bounded(capitalise(entry.word), 100)}**`,
        entry.pronunciation && `> *[ ${bounded(entry.pronunciation, 120)} ]*`,
        entry.partOfSpeech && `> *${bounded(entry.partOfSpeech, 120)}*`,
    ];
    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(header.filter(Boolean).join('\n'))
    );

    const definition = bounded(entry.definition.join('\n'), example ? 1600 : 2800);
    if (definition) {
        container
            .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Large))
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(`## 📘 Definition\n\n>>> *${definition}*`)
            );
    }
    if (example) {
        container
            .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Large))
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 📝 Example\n\n>>> ${bounded(example, 1600)}`
                )
            );
    }
    return container;
}

/** Leave room for the search summary and pagination on the same Components V2 message. */
export function definitionDisplay(entry: WordEntry) {
    const definitions = entry.definition
        .map((line, index) => `${index + 1}. ${escapeMarkdown(line)}`)
        .join('\n');
    return new TextDisplayBuilder().setContent(
        [
            `## ${escapeMarkdown(entry.word)}`,
            `*${escapeMarkdown(entry.partOfSpeech)}* · ${escapeMarkdown(entry.pronunciation)}`,
            '',
            definitions.length > 2000
                ? `${definitions.slice(0, 1999).toWellFormed()}…`
                : definitions,
        ].join('\n')
    );
}
