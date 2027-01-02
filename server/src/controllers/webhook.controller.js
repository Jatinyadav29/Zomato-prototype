const { problem, unexpected } = require("../services/whatsapp-errors");
const { createHash, createHmac, timingSafeEqual } = require("node:crypto");
const env = require("../config/env");

// Compare fixed-size digests even when the submitted token has a different length.
function digest(value) {
  return createHash("sha256").update(value).digest();
}

function verify(req, res) {
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
  if (mode !== "subscribe" || typeof token !== "string" || typeof challenge !== "string" ||
      !timingSafeEqual(digest(token), digest(env.WA_VERIFY_TOKEN))) {
    return problem(res, 403, "WhatsApp webhook verification failed.");
  }
  res.type("text/plain").send(challenge);
}

const WaInbound = require("../models/waInbound.model");
const WaMessage = require("../models/waMessage.model");
const retentionMs = 30 * 24 * 60 * 60 * 1000;

function validSignature(body, header) {
  if (!Buffer.isBuffer(body) || !/^sha256=[a-fA-F0-9]{64}$/.test(header || "")) return false;
  const expected = createHmac("sha256", env.WA_APP_SECRET).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(header.slice(7), "hex"));
}

const { matchCode } = require("../services/whatsapp-challenges");
const { changeConsent, off } = require("../services/whatsapp-bindings");

function actionFor(message) {
  if (message.type !== "text" || typeof message.text?.body !== "string" ||
      typeof message.from !== "string" || !/^[1-9]\d{1,14}$/.test(message.from)) return;
  const phone = "+" + message.from;
  const text = message.text.body.trim().toUpperCase();
  if (text === "STOP" || text === "UNSUBSCRIBE" || text === "STOP OFFERS") {
    const changes = text === "STOP OFFERS" ? { offers: false } : off;
    return () => changeConsent({ phone }, changes, "whatsapp");
  }
  if (/^FH-[A-Z0-9]{6}$/.test(text)) return () => matchCode(phone, text, message.id);
}

function parseEvents(batch) {
  const expiresAt = new Date(Date.now() + retentionMs);
  const events = [];
  function add(providerId, status, process) {
    if (typeof providerId !== "string" || !providerId) throw new Error("Invalid provider ID");
    const _id = JSON.stringify([providerId, status]);
    events.push({ record: { _id, providerId, status, expiresAt }, process });
  }
  for (const entry of batch.entry) {
    for (const { value } of entry.changes) {
      for (const message of value.messages ?? []) add(message.id, null, actionFor(message));
      for (const event of value.statuses ?? []) {
        if (typeof event.status !== "string" || !event.status) throw new Error("Invalid status");
        add(event.id, event.status, () => WaMessage.applyStatus(event.id, event.status));
      }
    }
  }
  return events;
}

// Completed receipts (including older T05 records) have no processingUntil.
// A short lease also lets a retry recover work interrupted by process exit.
async function processEvent({ record, process }) {
  const key = { _id: record._id };
  const processingUntil = new Date(Date.now() + 60000);
  const result = await WaInbound.updateOne(key, {
    $setOnInsert: { ...record, processingUntil },
  }, { upsert: true });
  if (!result.upsertedCount) {
    const retry = await WaInbound.updateOne({ ...key, processingUntil: { $lte: new Date() } },
      { $set: { processingUntil } });
    if (!retry.matchedCount) {
      if (await WaInbound.exists({ ...key, processingUntil: { $exists: true } })) {
        throw new Error("Event still processing");
      }
      return;
    }
  }
  const claim = { ...key, processingUntil };
  try {
    await process();
    await WaInbound.updateOne(claim, { $unset: { processingUntil: 1 } });
  } catch (error) {
    await WaInbound.updateOne(claim, { $set: { processingUntil: new Date(0) } });
    throw error;
  }
}

async function receive(req, res) {
  if (!validSignature(req.body, req.get("X-Hub-Signature-256"))) return problem(res, 401, "Missing or invalid WhatsApp webhook signature.");
  let events;
  try {
    events = parseEvents(JSON.parse(req.body.toString("utf8")));
  } catch {
    return problem(res, 400, "Invalid WhatsApp webhook payload.");
  }

  try {
    const writes = [];
    for (const event of events) {
      if (event.process) {
        await processEvent(event);
      } else {
        writes.push({ updateOne: {
          filter: { _id: event.record._id },
          update: { $setOnInsert: event.record },
          upsert: true,
        } });
      }
    }
    if (writes.length) await WaInbound.bulkWrite(writes);
  } catch (error) {
    return unexpected(res, error);
  }
  res.sendStatus(200);
}

module.exports = { verify, receive };
