const { createHmac, randomInt } = require("node:crypto");
const env = require("../config/env");
const { WaChallenge, WaQuota } = require("../models/waChallenge.model");

function digest(code) {
  return createHmac("sha256", env.WA_APP_SECRET).update(code).digest("hex");
}

// The built-in _id index serializes competing upserts for the same bucket.
// When three slots exist the filter misses and insertion conflicts with _id.
async function reserve(key, slot) {
  const cutoff = new Date(slot.at.getTime() - 15 * 60000);
  await WaQuota.updateOne({ _id: key }, { $pull: { slots: { at: { $lte: cutoff } } } });
  try {
    await WaQuota.updateOne({ _id: key, "slots.2": { $exists: false } },
      { $push: { slots: slot } }, { upsert: true });
    return true;
  } catch (err) {
    if (err.code !== 11000) throw err;
    return false;
  }
}

async function issue(user, phone) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const code = "FH-" + Array.from({ length: 6 }, () => alphabet[randomInt(36)]).join("");
  const expiresAt = new Date(Date.now() + 10 * 60000);
  const challenge = new WaChallenge({ user, phone, expiresAt, codeDigest: digest(code) });
  const slot = { challenge: challenge._id, at: new Date() };
  const keys = ["user:" + user, "phone:" + phone];
  let saved = false;
  try {
    for (const key of keys) {
      if (!await reserve(key, slot)) return null;
    }
    await challenge.save();
    saved = true;
    return { challengeId: challenge.id, code, expiresAt };
  } finally {
    if (!saved) {
      await WaQuota.updateMany({ _id: { $in: keys } },
        { $pull: { slots: { challenge: challenge._id } } });
    }
  }
}


async function matchCode(phone, code, providerId) {
  const active = {
    expiresAt: { $gt: new Date() }, usedAt: null, matchedAt: null, attempts: { $lt: 5 },
  };
  const codeDigest = digest(code);
  const matched = await WaChallenge.updateOne({ ...active, phone, codeDigest },
    { $set: { matchedAt: new Date() } });
  if (matched.matchedCount) return;

  // An identified code from the wrong sender counts against its challenge.
  // An unknown code counts against the sender's most recent open challenge.
  const known = await WaChallenge.findOne({ codeDigest }).sort({ _id: -1 });
  if (known && known.phone === phone) return;
  const target = known ? { _id: known._id } : { phone };
  await WaChallenge.findOneAndUpdate({ ...active, ...target, failedEvents: { $ne: providerId } },
    { $inc: { attempts: 1 }, $push: { failedEvents: providerId } }, { sort: { _id: -1 } });
}

module.exports = { issue, matchCode };
