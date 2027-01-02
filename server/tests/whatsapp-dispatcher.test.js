const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const Order = require("../src/models/order.model");
const { clock } = require("./helpers/auth");
const {
  notifications, phone, link, linkedCheckout, place, as, status, webhook, event, fake, cycle,
} = require("./helpers/notifications");

const { context, fetch } = notifications();
const settings = "/api/users/me/whatsapp";
let fixture, timer;
beforeEach(async t => {
  timer = clock(t);
  fixture = await linkedCheckout(context.api);
});
afterEach(() => assert.equal(fetch.mock.callCount(), 0));

function failing(kind) {
  return fake(async () => { throw Object.assign(new Error("simulated failure"), { kind }); });
}

async function neverResend(id, adapter, state, restore = async () => {}) {
  assert.equal((await event(id)).state, state);
  const count = adapter.send.mock.callCount();
  await restore();
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), count);
  assert.equal((await event(id)).state, state);
}

for (const reason of ["STOP", "unlink", "orderUpdates off", "outside allowlist", "older than one hour"]) {
  test(`OR-03 suppress permanently after checkout: ${reason}`, async () => {
    const id = await place(fixture);
    const { api } = context;
    const { customer } = fixture;
    const adapter = fake();
    switch (reason) {
      case "STOP":
        await webhook(api, { messages: [{
          id: "wamid.stop", from: phone.slice(1), type: "text", text: { body: "STOP" },
        }] }).expect(200);
        break;
      case "unlink":
        await as(api.delete(settings), customer).expect(200);
        break;
      case "orderUpdates off":
        await as(api.patch(settings), customer).send({ orderUpdates: false, offers: true }).expect(200);
        break;
      case "outside allowlist":
        await link(customer, "+12025550124");
        break;
      case "older than one hour":
        timer.tick(3600001);
        break;
    }
    await cycle(adapter);
    assert.equal(adapter.send.mock.callCount(), 0);
    await neverResend(id, adapter, "suppressed", () => link(customer));
  });
}

test("OR-03 an unchanged verified number still needs to be on the allowlist", async () => {
  await link(fixture.customer, "+12025550124");
  const id = await place(fixture);
  const adapter = fake();
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 0);
  await neverResend(id, adapter, "suppressed", () => link(fixture.customer));
});

test("OR-03 a customer cancellation supersedes an unsent receipt", async () => {
  const id = await place(fixture);
  await as(context.api.patch(`/api/orders/${id}/cancel`), fixture.customer)
    .send({ reason: "changed_mind" }).expect(200);
  const adapter = fake();
  await cycle(adapter);
  await cycle(adapter);
  assert.equal((await event(id)).state, "suppressed");
  assert.equal((await event(id, "cancelled")).state, "sent");
  assert.deepEqual(adapter.send.mock.calls.map(c => c.arguments[0].template), ["foodhub_order_cancelled"]);
});

test("T10 cancellation supersedes an unsent preparing update", async () => {
  const id = await place(fixture);
  await cycle(fake(async () => ({ providerId: "wamid.placed" })));
  await status(context.api, fixture.owner, id, "preparing").expect(200);
  await status(context.api, fixture.owner, id, "cancelled").expect(200);
  const adapter = fake();
  await cycle(adapter);
  await cycle(adapter);
  assert.equal((await event(id, "preparing")).state, "suppressed");
  assert.equal((await event(id, "cancelled")).state, "sent");
  assert.deepEqual(adapter.send.mock.calls.map(c => c.arguments[0].template), ["foodhub_order_cancelled"]);
});

test("OR-03 a fresh preparing event still sends on an hour-old order", async () => {
  const id = await place(fixture);
  timer.tick(3599999);
  await cycle(fake(async () => ({ providerId: "wamid.placed" })));
  assert.equal((await event(id)).state, "sent");
  timer.tick(2);
  await status(context.api, fixture.owner, id, "preparing").expect(200);
  const adapter = fake();
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 1);
  assert.equal((await event(id, "preparing")).state, "sent");
});

test("T11 simultaneous cycles acquire just one lease before sending", async () => {
  const id = await place(fixture);
  let claimed;
  const adapter = fake(async () => {
    claimed = await event(id);
    return { providerId: "wamid.claim" };
  });
  await Promise.all([cycle(adapter), cycle(adapter)]);
  assert.equal(adapter.send.mock.callCount(), 1);
  assert.equal(claimed.state, "sending");
  assert.ok(claimed.leaseUntil instanceof Date && claimed.leaseUntil > new Date());
  await neverResend(id, adapter, "sent");
});

test("T11 restart leaves an active lease alone, then marks an interrupted send uncertain", async () => {
  const id = await place(fixture);
  // Simulate death after the provider accepted the request but before recording the result.
  const placed = await event(id);
  await Order.collection.updateOne({ "events._id": placed._id }, { $set: {
    "events.$.state": "sending", "events.$.leaseUntil": new Date(Date.now() + 60000),
    "events.$.attempts": 1,
  } });
  const adapter = fake();
  await cycle(adapter);
  assert.equal((await event(id)).state, "sending");
  assert.equal(adapter.send.mock.callCount(), 0);
  timer.tick(60001);
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 0);
  await neverResend(id, adapter, "uncertain");
});

test("T11 checkout succeeds, transient failures retry at 30s, 2m, 10m then stop", async () => {
  const id = await place(fixture);
  const adapter = failing("transient");
  await cycle(adapter);
  let attempts = 1;
  for (const delay of [30000, 120000, 600000]) {
    const current = await event(id);
    assert.equal(current.state, "pending");
    assert.equal(current.attempts, attempts);
    assert.equal(current.nextAttemptAt.getTime(), Date.now() + delay);
    timer.tick(delay - 1);
    await cycle(adapter);
    assert.equal(adapter.send.mock.callCount(), attempts);
    timer.tick(1);
    await cycle(adapter);
    attempts++;
    assert.equal(adapter.send.mock.callCount(), attempts);
  }
  assert.equal((await event(id)).attempts, 4);
  timer.tick(601000);
  await neverResend(id, adapter, "failed");
});

test("T11 a successful retry stops further attempts", async () => {
  const id = await place(fixture);
  await cycle(failing("transient"));
  assert.equal((await event(id)).state, "pending");
  timer.tick(30000);
  const adapter = fake();
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 1);
  await neverResend(id, adapter, "sent", () => timer.tick(120000));
});

test("T11 consent revoked while a retry is pending suppresses that retry", async () => {
  const id = await place(fixture);
  const adapter = failing("transient");
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 1);
  await as(context.api.patch(settings), fixture.customer).send({ orderUpdates: false }).expect(200);
  timer.tick(30000);
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 1);
  await neverResend(id, adapter, "suppressed", () => link(fixture.customer));
});

for (const [kind, state] of [["permanent", "failed"], ["unknown", "uncertain"]]) {
  test(`T11 ${kind} outcome becomes ${state} immediately and is never retried`, async () => {
    const id = await place(fixture);
    const adapter = failing(kind);
    await cycle(adapter);
    assert.equal(adapter.send.mock.callCount(), 1);
    await neverResend(id, adapter, state, () => timer.tick(900000));
  });
}
