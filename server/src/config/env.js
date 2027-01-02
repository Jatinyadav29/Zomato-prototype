// The ONLY place that reads process.env.
// Every other file does: const env = require("../config/env");
require("dotenv").config({ quiet: true });

// Reads a positive whole number, or returns the fallback
function readCount(name, fallback) {
  const value = parseInt(process.env[name], 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const env = {
  PORT: process.env.PORT || 3000,
  NODE_ENV: process.env.NODE_ENV || "development",
  isProduction: process.env.NODE_ENV === "production",

  // How many reverse proxies sit in front of the app (Render's edge = 1,
  // Vercel rewrite -> Render = 2). Needed so req.ip is the real client IP for
  // rate limiting. Defaults to 1 in production, 0 (trust nothing) locally.
  TRUST_PROXY: readCount("TRUST_PROXY", process.env.NODE_ENV === "production" ? 1 : 0),

  MONGO_URI: process.env.MONGO_URI,
  WA_VERIFY_TOKEN: process.env.WA_VERIFY_TOKEN || "",
  WA_APP_SECRET: process.env.WA_APP_SECRET || "",
  WA_MODE: process.env.WA_MODE === "test" ? "test" : "mock",
  WA_SEND_ENABLED: process.env.WA_SEND_ENABLED === "true",
  WA_ACCESS_TOKEN: process.env.WA_ACCESS_TOKEN || "",
  WA_PHONE_NUMBER_ID: process.env.WA_PHONE_NUMBER_ID || "",
  WA_GRAPH_VERSION: process.env.WA_GRAPH_VERSION || "",
  WA_ALLOWED_RECIPIENTS: (process.env.WA_ALLOWED_RECIPIENTS || "")
    .split(",").map(phone => phone.trim()).filter(phone => /^\+[1-9]\d{1,14}$/.test(phone)),
  WA_DEMO_EMAILS: (process.env.WA_DEMO_EMAILS || "customer@foodhub.com,owner@foodhub.com")
    .split(",").map(email => email.trim().toLowerCase()).filter(Boolean),

  // Optional. Leave empty to run without the cache.
  REDIS_URL: process.env.REDIS_URL || "",

  ACCESS_TOKEN_SECRET: process.env.ACCESS_TOKEN_SECRET,
  REFRESH_TOKEN_SECRET: process.env.REFRESH_TOKEN_SECRET,
  ACCESS_TOKEN_EXPIRY: process.env.ACCESS_TOKEN_EXPIRY || "15m",
  REFRESH_TOKEN_EXPIRY: process.env.REFRESH_TOKEN_EXPIRY || "7d",

  // Only used by the seed script
  CUSTOMER_COUNT: readCount("CUSTOMER_COUNT", 900000),
  OWNER_COUNT: readCount("OWNER_COUNT", 100000),
  RESTAURANT_COUNT: readCount("RESTAURANT_COUNT", 1000000),
  ORDER_COUNT: readCount("ORDER_COUNT", 10000000),
  REVIEW_COUNT: readCount("REVIEW_COUNT", 2000000),
  MIN_MENU_ITEMS: readCount("MIN_MENU_ITEMS", 15),
  MAX_MENU_ITEMS: readCount("MAX_MENU_ITEMS", 25),
  SEED_END_DATE: process.env.SEED_END_DATE || "",
};

// Returns a list of problems with the JWT secrets: { message, fatal }.
// Missing or shared secrets are always fatal. Weak or example secrets are only
// fatal in production, so the .env.example values still work while learning.
function checkAuthSecrets() {
  const secrets = {
    ACCESS_TOKEN_SECRET: env.ACCESS_TOKEN_SECRET,
    REFRESH_TOKEN_SECRET: env.REFRESH_TOKEN_SECRET,
  };
  const problems = [];

  for (const [name, value] of Object.entries(secrets)) {
    if (!value) {
      problems.push({ message: `${name} must be set in .env`, fatal: true });
    } else if (value.length < 32 || value.includes("change-me")) {
      problems.push({
        message: `${name} is too weak (use a random string of 32+ characters)`,
        fatal: env.isProduction,
      });
    }
  }
  if (
    secrets.ACCESS_TOKEN_SECRET &&
    secrets.ACCESS_TOKEN_SECRET === secrets.REFRESH_TOKEN_SECRET
  ) {
    problems.push({
      message: "ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET must be different",
      fatal: true,
    });
  }
  return problems;
}

// Freeze so no file can change a setting by accident
module.exports = Object.freeze({ ...env, checkAuthSecrets });
