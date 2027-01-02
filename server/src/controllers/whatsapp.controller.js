const env = require("../config/env");
const User = require("../models/user.model");
const { issue } = require("../services/whatsapp-challenges");

async function create(req, res) {
  const user = await User.findById(req.user.id).select("email role").lean();
  if (user?.role !== "customer" || env.WA_DEMO_EMAILS.includes(user.email)) {
    return res.sendStatus(403);
  }
  const phone = req.body?.phone;
  if (typeof phone !== "string" || !/^\+[1-9]\d{1,14}$/.test(phone)) return res.sendStatus(400);
  const challenge = await issue(user._id, phone);
  if (!challenge) return res.sendStatus(429);
  res.status(201).json(challenge);
}

module.exports = { create };
