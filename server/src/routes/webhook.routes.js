const express = require("express");
const env = require("../config/env");
const { verify, receive } = require("../controllers/webhook.controller");

const router = express.Router();

router.use((req, res, next) => {
  if (!env.WA_VERIFY_TOKEN || !env.WA_APP_SECRET) return res.sendStatus(503);
  next();
});

router.get("/", verify);
router.post("/", express.raw({ type: () => true, inflate: false, limit: "3mb" }), receive);
router.all("/", (req, res) => res.sendStatus(405));

module.exports = router;
