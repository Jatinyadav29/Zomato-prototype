const mongoose = require("mongoose");
const env = require("../config/env");
const WaInbound = require("../models/waInbound.model");
const { WaChallenge } = require("../models/waChallenge.model");
const Order = require("../models/order.model");
const WaMessage = require("../models/waMessage.model");

async function createWhatsAppIndexes() {
  try {
    await mongoose.connect(env.MONGO_URI, { autoIndex: false, autoCreate: false });
    const duplicates = await WaMessage.aggregate([
      { $group: { _id: "$providerId", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 1 },
    ]);
    if (duplicates.length) {
      console.error("Resolve duplicate WhatsApp provider IDs before indexing");
      process.exitCode = 1;
      return;
    }
    await WaInbound.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await WaChallenge.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
    await WaMessage.collection.createIndex({ providerId: 1 }, { unique: true });
    await Order.collection.createIndex(
      { "events.state": 1, "events.nextAttemptAt": 1 },
      { partialFilterExpression: { "events.0": { $exists: true } } },
    );
    console.log("WhatsApp indexes ready");
  } finally {
    await mongoose.disconnect();
  }
}

createWhatsAppIndexes().catch(() => {
  console.error("Could not create WhatsApp indexes");
  process.exitCode = 1;
});
