const redis = require("../config/redis");

// Deletes every cached key that matches a pattern (or a list of patterns).
// Example: await clearCache("cache:/api/restaurants/123/menu*")
//
// Uses SCAN, never KEYS: KEYS blocks Redis while it walks the whole database.
// Errors are only logged, a failed clear must never fail the request.
async function clearCache(patterns) {
  if (!redis || redis.status !== "ready") {
    return;
  }

  const list = Array.isArray(patterns) ? patterns : [patterns];

  try {
    for (const pattern of list) {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 500);
        cursor = nextCursor;
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } while (cursor !== "0");
    }
  } catch (err) {
    console.error("clearCache failed:", err.message);
  }
}

module.exports = clearCache;
