const mongoose = require("mongoose");
const env = require("../config/env");
const WaInbound = require("../models/waInbound.model");
const { WaChallenge } = require("../models/waChallenge.model");

async function createExpiryIndexes() {
  try {
    await mongoose.connect(env.MONGO_URI, { autoIndex: false, autoCreate: false });
    await WaInbound.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await WaChallenge.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
    console.log("WhatsApp inbound and challenge expiry indexes ready");
  } finally {
    await mongoose.disconnect();
  }
}

createExpiryIndexes().catch(() => {
  console.error("Could not create WhatsApp expiry indexes");
  process.exitCode = 1;
});
