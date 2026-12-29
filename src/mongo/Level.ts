import { model, Schema } from 'mongoose';

/**
 * Represents a schema for storing the users Level data
 */
const Level = new Schema({
    GuildId: { default: null, type: String },
    IdJoined: { type: String, unique: true },
    Level: { default: null, type: Number },
    UserId: { default: null, type: String },
    Xp: { default: null, type: Number },
});

// The leaderboard and rank card use the same ordering for tied scores.
Level.index({ GuildId: 1, Xp: -1, UserId: 1 });

export default model('Level', Level, 'Level');
