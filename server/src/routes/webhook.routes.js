const { problem, unexpected } = require("../services/whatsapp-errors");
const express = require("express");
const env = require("../config/env");
const { verify, receive } = require("../controllers/webhook.controller");

const router = express.Router();

router.use((req, res, next) => {
  if (!env.WA_VERIFY_TOKEN || !env.WA_APP_SECRET) return problem(res, 503, "WhatsApp webhook is currently unavailable.");
  next();
});

router.get("/", verify);
router.post("/", express.raw({ type: () => true, inflate: false, limit: "3mb" }), receive);
router.all("/", (req, res) => problem(res, 405, "Use GET or POST for this webhook."));

router.use((req, res) => problem(res, 404, "WhatsApp webhook route not found."));
router.use((err, req, res, next) => {
  if (err.status === 413) return problem(res, 413, "Webhook payload is too large.");
  if (err.status === 415) return problem(res, 415, "Unsupported webhook encoding.");
  if (err.status === 400) return problem(res, 400, "Invalid webhook request.");
  return unexpected(res, err);
});

module.exports = router;
