const env = require("../config/env");
const User = require("../models/user.model");
const { issue } = require("../services/whatsapp-challenges");

const { isObjectIdOrHexString } = require("mongoose");
const { WaChallenge } = require("../models/waChallenge.model");
const { WaBinding } = require("../models/waBinding.model");
const { choices, changePhone, changeConsent } = require("../services/whatsapp-bindings");

async function eligible(req, res, next) {
  const user = await User.findById(req.user.id).select("email role").lean();
  if (user?.role !== "customer" || env.WA_DEMO_EMAILS.includes(user.email)) {
    return res.sendStatus(403);
  }
  next();
}

async function create(req, res) {
  const phone = req.body?.phone;
  if (typeof phone !== "string" || !/^\+[1-9]\d{1,14}$/.test(phone)) return res.sendStatus(400);
  const challenge = await issue(req.user.id, phone);
  if (!challenge) return res.sendStatus(429);
  res.status(201).json(challenge);
}

async function confirm(req, res) {
  if (!isObjectIdOrHexString(req.params.id)) return res.sendStatus(404);
  const key = { _id: req.params.id, user: req.user.id };
  const now = new Date();
  const challenge = await WaChallenge.findOneAndUpdate({
    ...key, usedAt: null, matchedAt: { $ne: null }, attempts: { $lt: 5 }, expiresAt: { $gt: now },
  }, { $set: { usedAt: now } });
  if (!challenge) {
    const existing = await WaChallenge.findOne(key);
    if (!existing) return res.sendStatus(404);
    return res.sendStatus(existing.expiresAt <= now ? 410 : 409);
  }
  await changePhone(challenge.user, challenge.phone);
  res.sendStatus(200);
}

function settings(res, binding) {
  const linked = Boolean(binding?.phone);
  return res.json({ whatsapp: {
    linked,
    phoneLast4: linked ? binding.phone.slice(-4) : null,
    verifiedAt: linked ? binding.verifiedAt : null,
    orderUpdates: linked && binding.orderUpdates,
    offers: linked && binding.offers,
  } });
}

async function get(req, res) {
  return settings(res, await WaBinding.findById(req.user.id));
}

async function patch(req, res) {
  const fields = Object.keys(req.body ?? {});
  if (!fields.length || fields.some(key => !choices.includes(key) || typeof req.body[key] !== "boolean")) {
    return res.sendStatus(400);
  }
  const binding = await changeConsent({ _id: req.user.id }, req.body, "website");
  if (!binding) return res.sendStatus(409);
  return settings(res, binding);
}

async function unlink(req, res) {
  return settings(res, await changePhone(req.user.id, null));
}

module.exports = { eligible, create, confirm, get, patch, unlink };
