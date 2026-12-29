import './Environment.js';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import { serve } from 'bun';
import { Meme } from '../src/commands/fun/Meme.js';
import { log } from '../src/utils/Console.js';

afterEach(() => mock.restore());

test('Reddit requests resolve the maintained Axios version', () => {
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

test('the meme command and button share a bounded listing and discard unsuitable entries', async () => {
    const post = {
        title: 'example',
        id: 'test',
        url: 'https://i.redd.it/test.png',
        ups: 42,
        over_18: false,
    };
    const get = spyOn(axios, 'get').mockResolvedValue({
        data: {
            data: {
                children: [
                    post,
                    { ...post, over_18: true },
                    { ...post, over_18: undefined },
                    { ...post, url: 'https://example.invalid/other.png' },
                    { ...post, spoiler: true },
                    { ...post, id: 'second', url: 'https://i.redd.it/second.jpg' },
                ].map((data) => ({ data })),
            },
        },
    });
    const command = new Meme();
    const first = interaction();
    const second = interaction(true);
    await Promise.all([command.meme(first), command.buttonInteraction(second)]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][1]).toMatchObject({ timeout: 8000, maxContentLength: 2_000_000 });
    const posts = JSON.stringify([first.editReply.mock.calls, second.editReply.mock.calls]);
    expect(posts).toContain('test.png');
    expect(posts).toContain('second.jpg');
    expect(posts).not.toContain('other.png');
    expect(first.deferReply).toHaveBeenCalledTimes(1);
    expect(second.deferUpdate).toHaveBeenCalledTimes(1);
});

test('empty listings and failures allow another click without replacing a good image', async () => {
    const command = new Meme();
    spyOn(log, 'warn').mockImplementation(() => undefined);
    const get = spyOn(axios, 'get')
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce({ data: { data: { children: [] } } });
    const click = interaction(true);
    await command.buttonInteraction(click);
    await command.buttonInteraction(click);
    expect(get).toHaveBeenCalledTimes(2);
    expect(click.followUp).toHaveBeenCalledTimes(2);
    expect(click.editReply).not.toHaveBeenCalled();
    click.user.id = 'other';
    await command.buttonInteraction(click);
    expect(get).toHaveBeenCalledTimes(2);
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
