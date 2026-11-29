const Redis = require("ioredis");
const env = require("./env");

// Redis is optional. If REDIS_URL is not set we export null and the app
// simply skips caching. Every file that uses redis must check for null.
let redis = null;

if (env.REDIS_URL) {
  redis = new Redis(env.REDIS_URL, {
    // Fail fast instead of waiting: if Redis is down we just use MongoDB.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 1000,
    // Reconnect slowly (up to every 30s) so a dead Redis does not spam logs
    retryStrategy: (times) => Math.min(times * 1000, 30000),
  });

  redis.on("ready", () => console.log("Redis connected"));

  // Without this listener ioredis would crash the app on connection errors.
  // Only log when the message changes, so a retry loop does not flood the logs.
  let lastError = "";
  redis.on("error", (err) => {
    if (err.message !== lastError) {
      lastError = err.message;
      console.error("Redis error:", err.message);
    }
  });
  redis.on("ready", () => {
    lastError = "";
  });
} else {
  console.log("REDIS_URL not set, caching is disabled");
}

module.exports = redis;
