const env = require("./config/env");
const app = require("./app");
const connectDB = require("./config/db");
const mongoose = require("mongoose");
const redis = require("./config/redis");

// A bug that escapes Express should be logged, then let the host restart us.
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  process.exit(1);
});

const PORT = env.PORT;

async function startServer() {
  const secretProblems = env.checkAuthSecrets();
  for (const { message, fatal } of secretProblems) {
    console[fatal ? "error" : "warn"](
      `${fatal ? "Error" : "Warning"}: ${message}`,
    );
  }
  if (secretProblems.some((p) => p.fatal)) {
    process.exit(1);
  }

  try {
    await connectDB();
    const server = app.listen(PORT, () => {
      console.log(`Server running on port ${PORT} (${env.NODE_ENV})`);
    });

    // Render sends SIGTERM on every deploy/restart: finish in-flight requests,
    // then close MongoDB and Redis cleanly instead of dropping connections.
    const shutdown = (signal) => {
      console.log(`${signal} received, shutting down`);
      server.close(async () => {
        await mongoose.connection.close().catch(() => {});
        if (redis) await redis.quit().catch(() => {});
        process.exit(0);
      });
      // Force-exit if something hangs
      setTimeout(() => process.exit(1), 10000).unref();
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  } catch (err) {
    console.error("Failed to start server:", err.message);
    process.exit(1);
  }
}

startServer();
