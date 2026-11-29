const redis = require("../config/redis");

// Caches the JSON response of a GET route in Redis.
// Usage: router.get("/path", cache(300), controller)
//
// key = "cache:" + the full URL (query string included), so every page/filter
// gets its own entry. For routes that depend on who is logged in, pass
// { perUser: true } and put it AFTER authUser: the user id is added to the key.
//
// If Redis is missing, not connected or throws, we skip the cache and the
// request goes to MongoDB as usual.
function cache(ttlSeconds, options = {}) {
  return async (req, res, next) => {
    if (!redis || redis.status !== "ready") {
      return next();
    }

    let key = `cache:${req.originalUrl}`;
    if (options.perUser) {
      if (!req.user) {
        return next();
      }
      key += `:user:${req.user.id}`;
    }

    try {
      const cached = await redis.get(key);
      if (cached) {
        res.set("X-Cache", "HIT");
        res.type("json");
        return res.send(cached);
      }
    } catch (err) {
      return next();
    }

    // Miss: wrap res.json so we can save the body before it is sent
    res.set("X-Cache", "MISS");
    const originalJson = res.json.bind(res);

    res.json = (body) => {
      // Only cache successful responses, never errors or 404s
      if (res.statusCode === 200) {
        redis.set(key, JSON.stringify(body), "EX", ttlSeconds).catch(() => {});
      }
      return originalJson(body);
    };

    next();
  };
}

module.exports = cache;
