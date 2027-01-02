const { randomUUID } = require("node:crypto");
const env = require("../config/env");
const Order = require("../models/order.model");
const Restaurant = require("../models/restaurant.model");
const { WaBinding, WaPhone } = require("../models/waBinding.model");
const WaMessage = require("../models/waMessage.model");
const WaInbound = require("../models/waInbound.model");
const cloud = require("./whatsapp-cloud");
const { orderTemplate } = require("./whatsapp-templates");

const mock = { async send() { return { providerId: "mock." + randomUUID() }; } };
const retryDelays = [30000, 120000, 600000];
const leaseMs = 60000;
const maxAgeMs = 3600000;
const hasEvents = { "events.0": { $exists: true } };

function current(type, status) {
  return type === status || (type === "placed" && status === "preparing");
}

async function messageFor(order, event) {
  if (!env.WA_SEND_ENABLED || !current(event.type, order.status)) return null;
  const [binding, restaurant] = await Promise.all([
    WaBinding.findOne({ _id: order.customer, orderUpdates: true }).select("phone verifiedAt").lean(),
    Restaurant.findById(order.restaurant).select("name").lean(),
  ]);
  if (!restaurant || !binding?.verifiedAt || !env.WA_ALLOWED_RECIPIENTS.includes(binding.phone)) return null;

  // Check ownership of the number and the latest order state after the claim.
  const [linked, latest] = await Promise.all([
    WaPhone.exists({ _id: binding.phone, user: order.customer }),
    Order.findById(order._id).select("status").lean(),
  ]);
  if (!linked || !current(event.type, latest?.status) ||
      Date.now() - event.createdAt.getTime() > maxAgeMs ||
      Date.now() + 10000 >= event.leaseUntil.getTime()) return null;
  return orderTemplate(order, event.type, restaurant, binding.phone);
}

async function finish(orderId, event, state, nextAttemptAt) {
  const changes = { "events.$.state": state };
  if (nextAttemptAt) changes["events.$.nextAttemptAt"] = nextAttemptAt;
  await Order.updateOne({
    _id: orderId,
    events: { $elemMatch: { _id: event._id, state: "sending", leaseUntil: event.leaseUntil } },
  }, { $set: changes, $unset: { "events.$.leaseUntil": 1 } });
}

async function recordSend(event, template, providerId) {
  await WaMessage.create({
    eventId: event._id, providerId, template, status: "sent", history: [{ status: "sent" }],
  });
  // A webhook can arrive between provider acceptance and the insert above.
  const statuses = ["failed", "delivered", "read"];
  const keys = statuses.map(status => JSON.stringify([providerId, status]));
  const early = await WaInbound.find({ _id: { $in: keys } }).select("status").lean();
  for (const status of statuses) {
    if (early.some(receipt => receipt.status === status)) await WaMessage.applyStatus(providerId, status);
  }
}

async function dispatch(orderId, candidate, adapter) {
  const now = new Date();
  const order = await Order.findOneAndUpdate({
    _id: orderId,
    events: { $elemMatch: { _id: candidate._id, state: "pending", nextAttemptAt: { $lte: now } } },
  }, {
    $set: { "events.$.state": "sending", "events.$.leaseUntil": new Date(now.getTime() + leaseMs) },
    $inc: { "events.$.attempts": 1 },
  }, { returnDocument: "after" }).select("+events").lean();
  if (!order) return; // Another worker won the claim.
  const event = order.events.find(item => item._id.equals(candidate._id));
  const message = await messageFor(order, event);
  if (!message) return finish(orderId, event, "suppressed");

  let result;
  try {
    result = await adapter.send(message);
  } catch (error) {
    if (error?.kind === "transient") {
      const delay = retryDelays[event.attempts - 1];
      if (delay) return finish(orderId, event, "pending", new Date(Date.now() + delay));
      return finish(orderId, event, "failed");
    }
    return finish(orderId, event, error?.kind === "permanent" ? "failed" : "uncertain");
  }
  if (!result?.providerId) return finish(orderId, event, "uncertain");
  // Never treat a persistence failure after send as a retryable adapter error.
  try {
    await recordSend(event, message.template, result.providerId);
  } catch {
    console.error("WhatsApp send record could not be saved");
    return finish(orderId, event, "uncertain");
  }
  await finish(orderId, event, "sent");
}

async function processDueEvents({ adapter = env.WA_MODE === "test" ? cloud : mock } = {}) {
  const now = new Date();
  // An expired send might already have reached Meta. Never reclaim it.
  await Order.updateMany({
    ...hasEvents, events: { $elemMatch: { state: "sending", leaseUntil: { $lte: now } } },
  }, {
    $set: { "events.$[expired].state": "uncertain" },
    $unset: { "events.$[expired].leaseUntil": 1 },
  }, { arrayFilters: [{ "expired.state": "sending", "expired.leaseUntil": { $lte: now } }] });

  const orders = await Order.find({
    ...hasEvents, events: { $elemMatch: { state: "pending", nextAttemptAt: { $lte: now } } },
  }).select("events").limit(50).lean();
  for (const order of orders) {
    for (const event of order.events) {
      if (event.state !== "pending" || event.nextAttemptAt > now) continue;
      try {
        await dispatch(order._id, event, adapter);
      } catch {
        // Any interrupted claim is recovered by the lease check next cycle.
        console.error("WhatsApp event processing failed");
      }
    }
  }
}

module.exports = { processDueEvents };
