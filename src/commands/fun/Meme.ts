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

const imagePost = z.object({
    id: z.string().regex(/^[a-z0-9]+$/i),
    over_18: z.literal(false),
    spoiler: z.literal(false).optional(),
    title: z.string().trim().min(1),
    ups: z.number(),
    url: z
        .string()
        .regex(
            /^https:\/\/(?:i\.redd\.it|i\.imgur\.com)\/[a-z0-9_-]+\.(?:jpg|jpeg|png|gif|webp)$/i
        ),
});

const listingEntry = z.object({ data: imagePost });

type ImagePost = z.infer<typeof imagePost>;

@Discord()
@Category('Fun')
export class Meme {
    private readonly posts: ImagePost[] = [];
    private loading?: Promise<void>;
    private expiresAt = 0;

    /** Share one bounded listing across simultaneous requests. Never download post URLs. */
    private async loadPosts() {
        const subreddit = subreddits[Math.floor(Math.random() * subreddits.length)];
        try {
            const { data } = await axios.get<unknown>(`https://api.reddit.com/r/${subreddit}/hot`, {
                headers: { 'User-Agent': `Ragnarok/${version} (Discord bot)` },
                maxContentLength: 2_000_000,
                params: { limit: 50, raw_json: 1 },
                timeout: 8000,
            });
            const listing = z
                .object({ data: z.object({ children: z.array(z.unknown()) }) })
                .parse(data);
            for (const child of listing.data.children) {
                const result = listingEntry.safeParse(child);
                if (result.success) {
                    this.posts.push(result.data.data);
                }
            }
            this.expiresAt = Date.now() + 120_000;
        } catch {
            log.warn('Could not load a Reddit image listing.');
        }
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

        const title = escapeMarkdown(post.title.slice(0, 256)).replaceAll(']', '\\]');
        const container = new ContainerBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `# 😂 Random Meme\n**[${title}](https://redd.it/${post.id})**\n👍 ${post.ups.toLocaleString('en')} upvotes`
                )
            )
            .addMediaGalleryComponents((gallery) =>
                gallery.addItems((item) => item.setURL(post.url))
            )
            .addActionRowComponents((row) =>
                row.addComponents(
                    new ButtonBuilder()
                        .setLabel('Next Meme')
                        .setStyle(ButtonStyle.Primary)
                        .setCustomId(`nextMeme_${interaction.user.id}`)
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
