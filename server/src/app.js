const express = require("express");
const cookieParser = require("cookie-parser");
const morgan = require("morgan");
<<<<<<< HEAD
const helmet = require("helmet");
const env = require("./config/env");
=======
const mongoose = require("mongoose");
const redis = require("./config/redis");
>>>>>>> 2042212 (Add /health endpoint and REDIS_URL to .env.example)

const authRoutes = require("./routes/auth.routes");
const restaurantRoutes = require("./routes/restaurant.routes");
const orderRoutes = require("./routes/order.routes");
const reviewRoutes = require("./routes/review.routes");
const analyticsRoutes = require("./routes/analytics.routes");
const { notFound, errorHandler } = require("./middlewares/error.middleware");

const app = express();

// Security headers (also removes X-Powered-By). No CORS middleware on purpose:
// the client is served from the same origin (Vite proxies /api). If the API ever
// moves to another origin, add cors() with an explicit origin allow-list.
app.use(helmet());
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

// Must come BEFORE restaurantRoutes, otherwise /api/restaurants/search
// would be caught by /api/restaurants/:id with id = "search".
app.use("/api", analyticsRoutes);

app.use("/api/restaurants", restaurantRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/reviews", reviewRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
