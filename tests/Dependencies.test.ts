import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { serve } from 'bun';
import { ComponentType, SeparatorSpacingSize } from 'discord.js';
import { Meme } from '../src/commands/fun/Meme.js';
import { log } from '../src/utils/Console.js';

afterEach(() => mock.restore());

test('meme requests resolve the maintained Axios version', () => {
    expect(axios.VERSION).toBe('1.23.0');
});

function interaction(button = false) {
    return {
        customId: 'nextMeme_12',
        user: { id: '12' },
        isButton: () => button,
        deferReply: mock(async () => undefined),
        deferUpdate: mock(async () => undefined),
        editReply: mock(async () => undefined),
        followUp: mock(async () => undefined),
        reply: mock(async () => undefined),
    };
}

const post = {
    title: 'example',
    postLink: 'https://redd.it/test',
    url: 'https://i.redd.it/test.png',
    ups: 42,
    nsfw: false,
    spoiler: false,
};

test('the meme command and button share a bounded listing and discard unsuitable entries', async () => {
    const get = spyOn(axios, 'get').mockResolvedValue({
        data: {
            memes: [
                post,
                post,
                { ...post, url: 'https://example.invalid/other.png' },
                {
                    ...post,
                    postLink: 'https://redd.it/second',
                    url: 'https://i.redd.it/second.jpg',
                },
            ],
        },
    });
    const command = new Meme();
    const first = interaction();
    const second = interaction(true);
    await Promise.all([command.meme(first), command.buttonInteraction(second)]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toMatch(/^https:\/\/meme-api\.com\/gimme\/[a-z_]+\/10$/);
    expect(get.mock.calls[0][1]).toMatchObject({
        timeout: 8000,
        maxContentLength: 2_000_000,
        maxRedirects: 0,
    });
    const posts = JSON.stringify([first.editReply.mock.calls, second.editReply.mock.calls]);
    expect(posts).toContain('test.png');
    expect(posts).toContain('second.jpg');
    expect(posts).not.toContain('other.png');
    expect(first.deferReply).toHaveBeenCalledTimes(1);
    expect(second.deferUpdate).toHaveBeenCalledTimes(1);
    for (const action of [first, second]) {
        const frame = action.editReply.mock.calls[0][0];
        const [header, top, buttons, bottom, gallery] = frame.components[0].toJSON().components;
        expect(header.content).toStartWith('# 😂 Random Meme\n> **[example](https://redd.it/');
        expect(header.content).toEndWith('> 👍 **Upvotes:** `42`');
        expect(top.spacing).toBe(SeparatorSpacingSize.Small);
        expect(buttons.components[0].custom_id).toBe('nextMeme_12');
        expect(bottom.spacing).toBe(SeparatorSpacingSize.Small);
        expect(gallery.type).toBe(ComponentType.MediaGallery);
        expect(gallery.items[0].description).toBe('example');
        expect(frame.allowedMentions).toEqual({ parse: [] });
    }
});

test('an unusable community feed falls back once without relaxing content or URL filters', async () => {
    const get = spyOn(axios, 'get')
        .mockResolvedValueOnce({
            data: {
                memes: [
                    { ...post, nsfw: true },
                    { ...post, nsfw: undefined },
                    { ...post, spoiler: true },
                    { ...post, spoiler: undefined },
                    { ...post, postLink: 'https://redd.it.example.invalid/danger' },
                    { ...post, url: 'https://i.redd.it.example.invalid/bad.jpg' },
                ],
            },
        })
        .mockResolvedValueOnce({ data: { memes: [post] } });
    const request = interaction();
    await new Meme().meme(request);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][0]).toBe('https://meme-api.com/gimme/10');
    expect(get.mock.calls[0][1].signal).toBe(get.mock.calls[1][1].signal);
    expect(JSON.stringify(request.editReply.mock.calls)).toContain('test.png');
});

test('empty listings and failures allow another click without replacing a good image', async () => {
    const command = new Meme();
    spyOn(log, 'warn').mockImplementation(() => undefined);
    const get = spyOn(axios, 'get')
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValue({ data: { memes: [] } });
    const click = interaction(true);
    await command.buttonInteraction(click);
    await command.buttonInteraction(click);
    expect(get).toHaveBeenCalledTimes(3);
    expect(click.followUp).toHaveBeenCalledTimes(2);
    expect(click.editReply).not.toHaveBeenCalled();
    click.user.id = 'other';
    await command.buttonInteraction(click);
    expect(get).toHaveBeenCalledTimes(3);
    expect(click.reply).toHaveBeenCalledTimes(1);
});

test('bounded Axios requests work against a local server', async () => {
    const server = serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () => Response.json({ ok: true }),
    });
    try {
        const response = await axios.get(`http://127.0.0.1:${server.port}/`, {
            timeout: 2000,
            maxContentLength: 1024,
        });
        expect(response.data).toEqual({ ok: true });
    } finally {
        server.stop(true);
    }
});
