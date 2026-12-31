import { randomBytes } from 'node:crypto';
import {
    type ButtonInteraction,
    ChannelType,
    type CommandInteraction,
    type ContainerBuilder,
    type Message,
    MessageFlags,
    type ModalSubmitInteraction,
    PermissionFlagsBits,
} from 'discord.js';
import { isValhallaEnabled } from '../../config/Config.js';
import { log } from '../Console.js';
import { gameError } from './Valhalla.js';

type Launcher = CommandInteraction | ButtonInteraction;
type Control = ButtonInteraction | ModalSubmitInteraction;
type End = 'cancel' | 'timeout' | 'complete';

export interface GameSession<T> {
    channelId: string;
    data: T;
    expiresAt: number;
    guildId: string;
    hostId: string;
    id: string;
    message?: Message;
}
type Render<T> = (
    session: GameSession<T>,
    reason?: End
) => ContainerBuilder | Promise<ContainerBuilder>;
interface Match<T> {
    edits: Promise<void>;
    onEnd?: (session: GameSession<T>) => void;
    render: Render<T>;
    session: GameSession<T>;
    timer: ReturnType<typeof setTimeout>;
}
interface Replay<T> {
    data: T;
    expiresAt: number;
    hostId: string;
    messageId: string;
}

function notice(interaction: Launcher | Control, content: string) {
    return interaction.reply({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
    });
}

function board(container: ContainerBuilder) {
    return {
        components: [container],
        flags: MessageFlags.IsComponentsV2 as const,
        allowedMentions: { parse: [] },
    };
}

// A component can still be clicked after a channel permission change.
function canPlay(interaction: Launcher | Control) {
    return (
        interaction.guildId &&
        interaction.channel?.type === ChannelType.GuildText &&
        interaction.appPermissions?.has(PermissionFlagsBits.SendMessages) &&
        interaction.memberPermissions?.has(PermissionFlagsBits.SendMessages)
    );
}

// A deleted board cannot receive another click, so release its room immediately.
const pendingBoards = new Map<string, () => void>();

export function forgetGameBoard(messageId: string) {
    pendingBoards.get(messageId)?.();
}

/** One live board per game and channel. Keep results briefly for a host rematch. */
export class GameSessions<T> {
    private readonly matches = new Map<string, Match<T>>();
    private readonly rooms = new Set<string>();
    private readonly recent = new Map<string, Replay<T>>();
    private readonly cooldown = new Set<string>();

    private readonly replaceResultOnReplay: boolean;

    constructor(options: { replaceResultOnReplay?: boolean } = {}) {
        this.replaceResultOnReplay = options.replaceResultOnReplay ?? false;
    }

    async launch(
        interaction: Launcher,
        load: () => Promise<T>,
        duration: number,
        render: Render<T>,
        onEnd?: (session: GameSession<T>) => void,
        onStart?: (session: GameSession<T>) => void
    ) {
        const { channelId, guildId } = interaction;
        const hostId = interaction.user.id;
        if (!(guildId && canPlay(interaction))) {
            await notice(interaction, 'Use a server text channel where we can both send messages.');
            return;
        }
        if (!isValhallaEnabled()) {
            await notice(
                interaction,
                'Word games are disabled until the bot owner configures Valhalla.'
            );
            return;
        }
        if (this.rooms.has(channelId)) {
            await notice(
                interaction,
                'This game is already running here. Join the current board or wait for it to end.'
            );
            return;
        }
        if (!interaction.isButton() && this.cooldown.has(hostId)) {
            await notice(interaction, 'Please wait a few seconds before starting another game.');
            return;
        }
        this.rooms.add(channelId);
        this.cooldown.add(hostId);
        setTimeout(() => this.cooldown.delete(hostId), 5000).unref();
        const id = randomBytes(8).toString('hex');
        try {
            // A replay of a revealed puzzle must overwrite its solution in the same message.
            if (interaction.isButton() && this.replaceResultOnReplay) {
                await interaction.deferUpdate();
            } else {
                await interaction.deferReply();
            }
            let data: T;
            try {
                data = await load();
            } catch (error) {
                await interaction.editReply({
                    content: gameError(error),
                    allowedMentions: { parse: [] },
                });
                return;
            }
            const session: GameSession<T> = {
                id,
                channelId,
                guildId,
                hostId,
                data,
                expiresAt: Date.now() + duration,
            };
            session.message = await interaction.editReply(board(await render(session)));
            const timer = setTimeout(
                () => this.finish(session, 'timeout'),
                Math.max(0, session.expiresAt - Date.now())
            ).unref();
            const match = { session, timer, render, onEnd, edits: Promise.resolve() };
            this.matches.set(id, match);
            pendingBoards.set(session.message.id, () => this.remove(match));
            onStart?.(session);
        } finally {
            if (!this.matches.has(id)) {
                this.rooms.delete(channelId);
            }
        }
    }

    active(session: GameSession<T>) {
        return this.matches.has(session.id) && session.expiresAt > Date.now();
    }

    async get(interaction: Control, id: string): Promise<GameSession<T> | undefined> {
        const session = this.matches.get(id)?.session;
        if (
            !(session && this.active(session)) ||
            session.guildId !== interaction.guildId ||
            session.channelId !== interaction.channelId ||
            session.message?.id !== interaction.message?.id
        ) {
            await notice(interaction, 'This board is no longer active. Start a new game.');
            return;
        }
        if (!canPlay(interaction)) {
            await notice(interaction, 'You need permission to send messages here to play.');
            return;
        }
        return session;
    }

    async replay(interaction: ButtonInteraction, id: string): Promise<T | undefined> {
        const result = this.recent.get(id);
        if (
            !result ||
            result.messageId !== interaction.message.id ||
            result.expiresAt <= Date.now()
        ) {
            await notice(interaction, 'This replay has expired. Start a new game.');
            return;
        }
        if (result.hostId !== interaction.user.id) {
            await notice(interaction, 'Only the host can replay this game.');
            return;
        }
        if (this.rooms.has(interaction.channelId) || !canPlay(interaction)) {
            await notice(
                interaction,
                'Wait for the current game to finish and check your channel permissions.'
            );
            return;
        }
        this.recent.delete(id);
        return result.data;
    }

    async refresh(session: GameSession<T>) {
        const match = this.matches.get(session.id);
        if (!match) {
            return;
        }
        // Queue message edits so a slower intermediate update cannot replace the final score.
        match.edits = match.edits
            .then(async () => {
                if (!this.active(session)) {
                    return;
                }
                await session.message?.edit(board(await match.render(session)));
            })
            .catch(() => {
                this.remove(match);
                log.warn('Could not refresh a game board. Closing the game.');
            });
        await match.edits;
    }

    private remove(match: Match<T>) {
        if (this.matches.delete(match.session.id)) {
            clearTimeout(match.timer);
            if (match.session.message) {
                pendingBoards.delete(match.session.message.id);
            }
            this.rooms.delete(match.session.channelId);
            match.onEnd?.(match.session);
        }
    }

    async finish(session: GameSession<T>, reason: End) {
        const match = this.matches.get(session.id);
        if (!(match && session.message)) {
            return;
        }
        this.remove(match);
        await match.edits;
        try {
            await session.message.edit(board(await match.render(session, reason)));
            const duration = 600_000;
            if (this.recent.size >= 500) {
                const oldest = this.recent.keys().next().value;
                if (oldest) {
                    this.recent.delete(oldest);
                }
            }
            this.recent.set(session.id, {
                hostId: session.hostId,
                data: session.data,
                messageId: session.message.id,
                expiresAt: Date.now() + duration,
            });
            setTimeout(() => this.recent.delete(session.id), duration).unref();
        } catch {
            log.warn('Could not post a game result. The board may have been removed.');
        }
    }
}
