const mongoose = require("mongoose");
const { Schema } = mongoose;

const challenge = new Schema({
  user: { type: Schema.Types.ObjectId, required: true },
  phone: { type: String, required: true },
  codeDigest: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  matchedAt: Date,
  usedAt: Date,
  failedEvents: [String],
}, { autoIndex: false, versionKey: false });

const quota = new Schema({
  _id: String,
  slots: [{ _id: false, challenge: Schema.Types.ObjectId, at: Date }],
}, { autoIndex: false, versionKey: false });

module.exports = {
  WaChallenge: mongoose.model("WaChallenge", challenge),
  WaQuota: mongoose.model("WaQuota", quota),
};
