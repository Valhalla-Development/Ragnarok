import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { MessageFlags } from 'discord.js';

import './Environment.js';
const { config } = await import('../src/config/Config.js');
const { SetAnnouncement } = await import('../src/commands/hidden/SetAnnouncement.js');
const { InteractionCreate } = await import('../src/events/InteractionCreate.js');
const { default: Announcement } = await import('../src/mongo/Announcement.js');
const { log } = await import('../src/utils/Console.js');
const { RagnarokComponent } = await import('../src/utils/Util.js');

const initialConfig = { ...config };
afterEach(() => {
    Object.assign(config, initialConfig);
    mock.restore();
});

function setup() {
    config.ENABLE_LOGGING = false;
    spyOn(log, 'error').mockImplementation(() => undefined);
    const interaction = {
        channel: { isTextBased: () => true },
        commandName: 'ask',
        deferred: false,
        editReply: mock(async () => undefined),
        fetchReply: mock(async () => null),
        followUp: mock(async () => undefined),
        guild: { name: 'test' },
        isAutocomplete: () => false,
        isButton: () => false,
        isChatInputCommand: () => true,
        isCommand: () => true,
        isMessageComponent: () => false,
        isModalSubmit: () => false,
        isRepliable: () => true,
        replied: false,
        reply: mock(async () => undefined),
        toString: () => '/ask private prompt',
        user: { id: 'member' },
    };
    const client = {
        executeInteraction: mock(async () => {
            throw new Error('internal detail');
        }),
    };
    return {
        interaction,
        run: () => new InteractionCreate().onInteraction([interaction], client),
        client,
    };
}

test('command failures acknowledge once without publishing internal errors', async () => {
    const { interaction, run } = setup();
    await run();
    expect(interaction.reply.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
    expect(interaction.reply.mock.calls[0][0].content).not.toContain('internal detail');
    interaction.replied = true;
    await run();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
});

test('deferred failures finish the reply or preserve the active component', async () => {
    const { interaction, run } = setup();
    interaction.deferred = true;
    await run();
    interaction.isMessageComponent = () => true;
    await run();
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
    expect(interaction.followUp.mock.calls[0][0].flags).toBe(MessageFlags.Ephemeral);
});

test('private prompts and jump links stay out of command logs', async () => {
    const { interaction, run, client } = setup();
    config.ENABLE_LOGGING = true;
    config.COMMAND_LOGGING_CHANNEL = undefined;
    const logged = spyOn(log, 'command').mockImplementation(() => undefined);
    client.executeInteraction.mockResolvedValue(undefined);
    interaction.ephemeral = true;
    await run();
    expect(logged.mock.calls[0][0].command).toBe('/ask');
    expect(interaction.fetchReply).not.toHaveBeenCalled();
});

test('deferred component replies suppress pings and leave visibility unchanged', async () => {
    const { interaction } = setup();
    interaction.deferred = true;
    await RagnarokComponent(interaction, 'Error', '@everyone', true);
    expect(interaction.editReply.mock.calls[0][0]).toMatchObject({
        allowedMentions: { parse: [] },
        flags: MessageFlags.IsComponentsV2,
    });
});

test('announcement modal requires current ownership and updates in place', async () => {
    const { interaction } = setup();
    const write = spyOn(Announcement, 'updateOne').mockResolvedValue({});
    config.OWNER_IDS = ['owner'];
    const modal = {
        ...interaction,
        deferReply: async () => undefined,
        fields: { getTextInputValue: () => '  news  ' },
    };
    await new SetAnnouncement().handleModal(modal);
    expect(write).not.toHaveBeenCalled();
    modal.user.id = 'owner';
    await new SetAnnouncement().handleModal(modal);
    expect(write).toHaveBeenCalledWith({}, { $set: { Message: 'news' } }, { upsert: true });
});
