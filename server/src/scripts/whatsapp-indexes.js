const mongoose = require("mongoose");
const env = require("../config/env");
const WaInbound = require("../models/waInbound.model");

async function createExpiryIndex() {
  try {
    await mongoose.connect(env.MONGO_URI, { autoIndex: false, autoCreate: false });
    await WaInbound.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    console.log("WhatsApp inbound expiry index ready");
  } finally {
    await mongoose.disconnect();
  }
}

createExpiryIndex().catch(() => {
  console.error("Could not create WhatsApp inbound expiry index");
  process.exitCode = 1;
});
