import { model, Schema } from 'mongoose';

// One private seed per server and UTC day. The answer key stays out of MongoDB.
const deck = new Schema({
    _id: { required: true, type: String },
    Seed: { required: true, type: String },
    ExpiresAt: { required: true, type: Date, expires: 0 },
});

const score = new Schema({
    _id: { required: true, type: String },
    Challenge: { required: true, type: String },
    UserId: { required: true, type: String },
    Round: { required: true, default: 0, type: Number },
    Score: { required: true, default: 0, type: Number },
    FinishedAt: { type: Date },
    ExpiresAt: { required: true, type: Date, expires: 0 },
});

score.index({ Challenge: 1, Round: 1, Score: -1, FinishedAt: 1, UserId: 1 });

export const DailyDeck = model('DailyDeck', deck, 'DailyDeck');
export const DailyScore = model('DailyScore', score, 'DailyScore');
