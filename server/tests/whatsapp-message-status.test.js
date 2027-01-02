const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const {
  notifications, linkedCheckout, place, fake, cycle, event, webhook, phone,
} = require("./helpers/notifications");

const { context, fetch } = notifications();
afterEach(() => assert.equal(fetch.mock.callCount(), 0));

async function sendOrder(fixture, providerId) {
  const id = await place(fixture);
  const adapter = fake(async () => ({ providerId }));
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 1);
  const WaMessage = require("../src/models/waMessage.model");
  const lookup = () => WaMessage.findOne({ providerId }).lean();
  const sent = await lookup();
  assert.ok(sent, "expected WaMessage for accepted send");
  assert.equal(String(sent.eventId), String((await event(id))._id));
  assert.equal(sent.template, "foodhub_order_placed");
  assert.equal(sent.status, "sent");
  assert.equal(await WaMessage.countDocuments({ eventId: sent.eventId }), 1);
  return lookup;
}

function receipt(id, status) {
  return { id, status, recipient_id: phone.slice(1), timestamp: String(Math.floor(Date.now() / 1000)) };
}

test("WaMessage records the send and batched webhooks advance only the matching messages", async () => {
  const fixture = await linkedCheckout(context.api);
  const first = await sendOrder(fixture, "wamid.first");
  const second = await sendOrder(fixture, "wamid.second");
  const batch = { statuses: [receipt("wamid.first", "delivered"), receipt("wamid.second", "read")] };
  await webhook(context.api, batch).expect(200);
  assert.equal((await first()).status, "delivered");
  assert.equal((await second()).status, "read");
  await webhook(context.api, batch).expect(200);
  await webhook(context.api, { statuses: [receipt("wamid.first", "read")] }).expect(200);
  const message = await first();
  assert.equal(message.status, "read");
  assert.deepEqual(message.history.map(entry => entry.status), ["sent", "delivered", "read"]);
});

for (const current of ["delivered", "read"]) {
  test(`late sent, failed or earlier delivery receipts cannot replace ${current}`, async () => {
    const lookup = await sendOrder(await linkedCheckout(context.api), "wamid.late");
    const statuses = [current, "sent", "failed"];
    if (current === "read") statuses.push("delivered");
    for (const status of statuses) {
      await webhook(context.api, { statuses: [receipt("wamid.late", status)] }).expect(200);
      assert.equal((await lookup()).status, current);
    }
  });
}
