import { Category } from '@discordx/utilities';
import axios from 'axios';
import {
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    escapeMarkdown,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import { ButtonComponent, Discord, Slash } from 'discordx';
import { z } from 'zod';
import { version } from '../../../package.json' with { type: 'json' };
import { log } from '../../utils/Console.js';
import { RagnarokComponent } from '../../utils/Util.js';

const subreddits = [
    'memes',
    'bonehurtingjuice',
    'surrealmemes',
    'dankmemes',
    'meirl',
    'me_irl',
    'funny',
];

const batch = z.object({ memes: z.array(z.unknown()).max(50) });
const imagePost = z.object({
    postLink: z.string().regex(/^https:\/\/redd\.it\/[a-z0-9]+$/i),
    nsfw: z.literal(false),
    spoiler: z.literal(false),
    title: z.string().trim().min(1),
    ups: z.number(),
    url: z
        .string()
        .regex(
            /^https:\/\/(?:i\.redd\.it|i\.imgur\.com)\/[a-z0-9_-]+\.(?:jpg|jpeg|png|gif|webp)$/i
        ),
});

type ImagePost = z.infer<typeof imagePost>;

@Discord()
@Category('Fun')
export class Meme {
    private readonly posts: ImagePost[] = [];
    private loading?: Promise<void>;
    private expiresAt = 0;

    /** Share a bounded Meme API batch across requests. Never fetch URLs supplied by a post. */
    private async loadPosts() {
        const subreddit = subreddits[Math.floor(Math.random() * subreddits.length)];
        const signal = AbortSignal.timeout(8000);
        // Some communities have only videos or galleries. Try one general batch if needed.
        for (const source of [`${subreddit}/10`, '10']) {
            try {
                const { data } = await axios.get<unknown>(`https://meme-api.com/gimme/${source}`, {
                    headers: { 'User-Agent': `Ragnarok/${version} (Discord bot)` },
                    maxContentLength: 2_000_000,
                    maxRedirects: 0,
                    signal,
                    timeout: 8000,
                });
                for (const item of batch.parse(data).memes) {
                    const result = imagePost.safeParse(item);
                    if (
                        result.success &&
                        !this.posts.some((post) => post.url === result.data.url)
                    ) {
                        this.posts.push(result.data);
                    }
                }
                if (this.posts.length) {
                    this.expiresAt = Date.now() + 120_000;
                    return;
                }
            } catch (error) {
                const status = axios.isAxiosError(error) ? error.response?.status : undefined;
                if (status !== 404) {
                    log.warn(
                        `Meme API request failed (${status ?? 'network or invalid response'}).`
                    );
                    return;
                }
            }
        }
        log.warn('Meme API returned no suitable images.');
    }

    private async show(interaction: CommandInteraction | ButtonInteraction) {
        if (this.expiresAt <= Date.now()) {
            this.posts.length = 0;
        }
        if (!this.posts.length) {
            this.loading ??= this.loadPosts().finally(() => {
                this.loading = undefined;
            });
            await this.loading;
        }
        const [post] = this.posts.splice(Math.floor(Math.random() * this.posts.length), 1);
        if (!post) {
            const content = 'No images are available right now. Try again in a moment.';
            if (interaction.isButton()) {
                await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
            } else {
                await interaction.editReply({ content });
            }
            return;
        }

        const title = escapeMarkdown(post.title.replace(/\s+/g, ' ').slice(0, 256)).replaceAll(
            ']',
            '\\]'
        );
        const container = new ContainerBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        '# 😂 Random Meme',
                        `> **[${title}](${post.postLink})**`,
                        `> 👍 **Upvotes:** \`${post.ups.toLocaleString('en')}\``,
                    ].join('\n')
                )
            )
            .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
            .addActionRowComponents((row) =>
                row.addComponents(
                    new ButtonBuilder()
                        .setLabel('Next Meme')
                        .setStyle(ButtonStyle.Primary)
                        .setCustomId(`nextMeme_${interaction.user.id}`)
                )
            )
            .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
            .addMediaGalleryComponents((gallery) =>
                gallery.addItems((item) =>
                    item.setURL(post.url).setDescription(post.title.slice(0, 256))
                )
            );
        await interaction.editReply({
            allowedMentions: { parse: [] },
            attachments: [],
            components: [container],
            flags: MessageFlags.IsComponentsV2,
        });
    }

    /** Fetch a random meme from several subreddits. */
    @Slash({ description: 'Browse random memes from Reddit.' })
    async meme(interaction: CommandInteraction): Promise<void> {
        await interaction.deferReply();
        await this.show(interaction);
    }

    /** Keep the last image visible if the next listing is unavailable. */
    @ButtonComponent({ id: /^nextMeme_(\d+)$/ })
    async buttonInteraction(interaction: ButtonInteraction) {
        if (interaction.customId !== `nextMeme_${interaction.user.id}`) {
            await RagnarokComponent(interaction, 'Info', 'Start your own list with `/meme`.', true);
            return;
        }
        await interaction.deferUpdate();
        await this.show(interaction);
    }
}
