const express = require("express");
const cookieParser = require("cookie-parser");
const morgan = require("morgan");
const helmet = require("helmet");
const mongoose = require("mongoose");
const env = require("./config/env");
const redis = require("./config/redis");

const authRoutes = require("./routes/auth.routes");
const restaurantRoutes = require("./routes/restaurant.routes");
const orderRoutes = require("./routes/order.routes");
const reviewRoutes = require("./routes/review.routes");
const analyticsRoutes = require("./routes/analytics.routes");
const { notFound, errorHandler } = require("./middlewares/error.middleware");

const app = express();

// Behind Render / Vercel the TCP peer is the proxy, not the user. Without this,
// every user shares one rate-limit bucket (and express-rate-limit logs errors).
if (env.TRUST_PROXY > 0) {
  app.set("trust proxy", env.TRUST_PROXY);
}

// Security headers (also removes X-Powered-By). No CORS middleware on purpose:
// the browser always talks to ONE origin. In dev Vite proxies /api, in production
// client/vercel.json rewrites /api/* to the Render API. That keeps the
// sameSite=strict refresh cookie working. If the client ever calls the API
// directly from another origin, add cors() with an explicit allow-list.
app.use(helmet());
// Handle raw bytes before JSON parsing and keep verification URLs out of Morgan.
app.use("/api/webhooks/whatsapp", require("./routes/webhook.routes"));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use(morgan(env.isProduction ? "combined" : "dev"));

app.get("/", (req, res) => {
  res.json({ message: "FoodHub API is running" });
});

// Health check for the host / uptime monitors.
// Reads the connection state only and sends NO command to Redis, so frequent
// pings do not use up the Upstash free-tier command limit.
// Returns 503 only when MongoDB is down. Redis is optional.
app.get("/health", (req, res) => {
  const mongoStatus = mongoose.connection.readyState === 1 ? "up" : "down";

  let redisStatus = "disabled";
  if (redis) {
    redisStatus = redis.status === "ready" ? "up" : "down";
  }

  res.status(mongoStatus === "up" ? 200 : 503).json({
    status: mongoStatus === "up" ? "ok" : "error",
    mongodb: mongoStatus,
    redis: redisStatus,
    uptime: Math.round(process.uptime()),
  });
});

app.use("/api/auth", authRoutes);
app.use("/api", require("./routes/whatsapp.routes"));

// Must come BEFORE restaurantRoutes, otherwise /api/restaurants/search
// would be caught by /api/restaurants/:id with id = "search".
app.use("/api", analyticsRoutes);

app.use("/api/restaurants", restaurantRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/reviews", reviewRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
