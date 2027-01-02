const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const mongoose = require("mongoose");
const Order = require("../src/models/order.model");
const {
  notifications, phone, linkedCheckout, place, status, webhook, fake, cycle, event,
} = require("./helpers/notifications");

const { context, fetch } = notifications();

test("wa:indexes indexes only orders with events for dispatch and WaMessage by providerId", async () => {
  const uri = process.env.MONGO_URI;
  assert.equal(new URL(uri).hostname, "127.0.0.1");
  assert.equal(new URL(uri).port, String(mongoose.connection.port));
  assert.equal(require("../package.json").scripts["wa:indexes"], "node src/scripts/whatsapp-indexes.js");
  await Order.createCollection();
  execFileSync(process.execPath, ["-e",
    'require("dotenv").config = () => ({}); require("./src/scripts/whatsapp-indexes.js")'],
    { cwd: path.resolve(__dirname, ".."), env: { ...process.env, MONGO_URI: uri } });

  const due = (await Order.collection.indexes()).find(index =>
    index.key["events.nextAttemptAt"] && index.key["events.state"]);
  assert.ok(due?.partialFilterExpression, "expected partial due-event index");
  const id = await place(await linkedCheckout(context.api));
  await Order.collection.insertMany([{}, { events: [] }]);
  const included = await Order.collection.find(due.partialFilterExpression).toArray();
  assert.deepEqual(included.map(order => String(order._id)), [id]);

  const WaMessage = require("../src/models/waMessage.model");
  const indexes = await WaMessage.collection.indexes();
  assert.ok(indexes.some(index => Object.keys(index.key)[0] === "providerId"));
});

test("OR-02 preparing still allows the placed receipt in the same cycle", async () => {
  const fixture = await linkedCheckout(context.api);
  const id = await place(fixture);
  await status(context.api, fixture.owner, id, "preparing").expect(200);
  const adapter = fake(async ({ template }) => ({ providerId: "wamid." + template }));
  await cycle(adapter);
  assert.deepEqual(adapter.send.mock.calls.map(c => c.arguments[0].template),
    ["foodhub_order_placed", "foodhub_order_preparing"]);
  assert.equal((await event(id)).state, "sent");
});

test("OR-03 delivered suppresses a queued preparing message", async () => {
  const fixture = await linkedCheckout(context.api);
  const id = await place(fixture);
  await cycle(fake());
  for (const next of ["preparing", "delivered"]) {
    await status(context.api, fixture.owner, id, next).expect(200);
  }
  const adapter = fake(async () => ({ providerId: "wamid.delivered" }));
  await cycle(adapter);
  assert.equal((await event(id, "preparing")).state, "suppressed");
  assert.deepEqual(adapter.send.mock.calls.map(c => c.arguments[0].template), ["foodhub_order_delivered"]);
});

test("T11 one failed send does not block the other due orders in the cycle", async () => {
  const fixture = await linkedCheckout(context.api);
  const ids = [await place(fixture), await place(fixture), await place(fixture)];
  const attempted = [];
  const adapter = fake(async ({ button }) => {
    attempted.push(button);
    if (attempted.length === 1) throw Object.assign(new Error("rejected"), { kind: "permanent" });
    return { providerId: "wamid." + button };
  });
  await cycle(adapter);
  assert.deepEqual([...attempted].sort(), ids.sort());
  assert.deepEqual(await Promise.all(attempted.map(async id => (await event(id)).state)),
    ["failed", "sent", "sent"]);
});

async function sentMessage() {
  await place(await linkedCheckout(context.api));
  await cycle(fake());
  const WaMessage = require("../src/models/waMessage.model");
  const read = () => WaMessage.findOne({ providerId: "wamid.test" }).lean();
  assert.equal((await read()).status, "sent");
  return { WaMessage, read };
}

function receipt(status) {
  return { statuses: [{ id: "wamid.test", status, recipient_id: phone.slice(1), timestamp: "1798800000" }] };
}

test("a failed webhook status replaces sent", async () => {
  const { read } = await sentMessage();
  await webhook(context.api, receipt("failed")).expect(200);
  assert.equal((await read()).status, "failed");
});

test("status write failure returns 500 and exact replay applies the change once", async () => {
  const { WaMessage, read } = await sentMessage();
  const collMod = WaMessage.collection.name;
  const payload = receipt("delivered");
  const db = mongoose.connection.db;
  await db.command({ collMod, validator: { status: "sent" } });
  try {
    await webhook(context.api, payload).expect(500);
    assert.equal((await read()).status, "sent");
  } finally {
    await db.command({ collMod, validator: {} });
  }
  await webhook(context.api, payload).expect(200);
  const updated = await read();
  assert.equal(updated.status, "delivered");
  assert.deepEqual(updated.history.map(h => h.status), ["sent", "delivered"]);
});

test("Cloud HTTP 500 has unknown outcome and must not trigger another request", async () => {
  fetch.mock.mockImplementationOnce(async () => Response.json({ error: {} }, { status: 500 }));
  const { send } = require("../src/services/whatsapp-cloud");
  await assert.rejects(send({
    to: phone, template: "foodhub_order_preparing", language: "en",
    body: ["FH-89ABCDEF", "Test Kitchen"], button: "0123456789abcdef89abcdef",
  }), { kind: "unknown" });
  assert.equal(fetch.mock.callCount(), 1);
});

test("Cloud fetch receives a 10 second abort signal shorter than the active lease", async t => {
  const id = await place(await linkedCheckout(context.api));
  const timeout = t.mock.method(AbortSignal, "timeout");
  let signal, remaining;
  fetch.mock.mockImplementationOnce(async (url, options) => {
    signal = options?.signal ?? url.signal;
    remaining = (await event(id)).leaseUntil.getTime() - Date.now();
    return Response.json({ messages: [{ id: "wamid.timeout" }] });
  });
  await cycle();
  assert.ok(signal instanceof AbortSignal);
  assert.ok(timeout.mock.calls.some(call => call.arguments[0] === 10000 && call.result === signal));
  assert.ok(remaining > 10000);
  assert.equal((await event(id)).state, "sent");
});
