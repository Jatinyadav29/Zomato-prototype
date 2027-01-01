const { before, after, afterEach, mock } = require("node:test");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const supertest = require("supertest");

function assertLocal(host) {
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`Refusing to use MongoDB host ${host}`);
  }
}

// Each test file runs in its own process with a separate MongoDB instance.
function setup({ redis = null, production = false } = {}) {
  const context = {};
  let mongo;

  before(async () => {
    mongo = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
    const uri = mongo.getUri("foodhub_test");
    assertLocal(new URL(uri).hostname);
    Object.assign(process.env, {
      DOTENV_CONFIG_PATH: path.join(__dirname, randomUUID(), "missing"),
      NODE_ENV: production ? "production" : "test",
      PORT: "0",
      TRUST_PROXY: "0",
      MONGO_URI: uri,
      REDIS_URL: "",
      ACCESS_TOKEN_SECRET: randomUUID(),
      REFRESH_TOKEN_SECRET: randomUUID(),
      ACCESS_TOKEN_EXPIRY: "15m",
      REFRESH_TOKEN_EXPIRY: "7d",
    });

    // env.js calls config() directly, bypassing dotenv's preload options.
    const config = mock.method(require("dotenv"), "config", () => ({ parsed: {} }));
    try {
      require("../../src/config/env");
    } finally {
      config.mock.restore();
    }

    if (redis) {
      const id = require.resolve("../../src/config/redis");
      require(id);
      require.cache[id].exports = redis;
    }

    await mongoose.connect(uri, { autoIndex: false });
    context.api = supertest(require("../../src/app"));
  });

  afterEach(async () => {
    const connection = mongoose.connection;
    assertLocal(connection.host);
    if (connection.port !== mongo.instanceInfo.port || connection.name !== "foodhub_test") {
      throw new Error("Refusing to clean an unexpected database");
    }
    for (const collection of Object.values(connection.collections)) {
      await collection.deleteMany({});
    }
  });

  after(async () => {
    try {
      await mongoose.disconnect();
    } finally {
      await mongo?.stop();
    }
  });

  return context;
}

module.exports = { setup };
