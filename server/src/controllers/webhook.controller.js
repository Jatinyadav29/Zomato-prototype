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
    return res.sendStatus(403);
  }
  res.type("text/plain").send(challenge);
}

const WaInbound = require("../models/waInbound.model");
const retentionMs = 30 * 24 * 60 * 60 * 1000;

function validSignature(body, header) {
  if (!Buffer.isBuffer(body) || !/^sha256=[a-fA-F0-9]{64}$/.test(header || "")) return false;
  const expected = createHmac("sha256", env.WA_APP_SECRET).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(header.slice(7), "hex"));
}

function inboundWrites(batch) {
  const expiresAt = new Date(Date.now() + retentionMs);
  const writes = [];

  function add(providerId, status = null) {
    if (typeof providerId !== "string" || !providerId) throw new Error("Invalid provider ID");
    // MongoDB enforces uniqueness on _id. Replays leave the original expiry intact.
    const _id = JSON.stringify([providerId, status]);
    writes.push({
      updateOne: {
        filter: { _id },
        update: { $setOnInsert: { providerId, status, expiresAt } },
        upsert: true,
      },
    });
  }

  for (const entry of batch.entry) {
    for (const { value } of entry.changes) {
      for (const message of value.messages ?? []) add(message.id);
      for (const event of value.statuses ?? []) {
        if (typeof event.status !== "string" || !event.status) throw new Error("Invalid status");
        add(event.id, event.status);
      }
    }
  }
  return writes;
}

async function receive(req, res) {
  if (!validSignature(req.body, req.get("X-Hub-Signature-256"))) return res.sendStatus(401);

  let writes;
  try {
    writes = inboundWrites(JSON.parse(req.body.toString("utf8")));
  } catch {
    return res.sendStatus(400);
  }

  try {
    if (writes.length) await WaInbound.bulkWrite(writes);
  } catch {
    // Driver errors may contain the original write data.
    return res.sendStatus(500);
  }
  res.sendStatus(200);
}

module.exports = { verify, receive };
