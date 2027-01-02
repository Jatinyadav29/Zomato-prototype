const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Order = require("../src/models/order.model");
const { notifications, linkedCheckout, place, as, status, events } = require("./helpers/notifications");

const { context, fetch } = notifications();
let fixture;
beforeEach(async () => {
  fixture = await linkedCheckout(context.api);
});

function cancel(id) {
  return as(context.api.patch(`/api/orders/${id}/cancel`), fixture.customer)
    .send({ reason: "changed_mind" });
}

function privateResponse({ body }) {
  assert.doesNotMatch(JSON.stringify(body), /"events":/);
}

// Enforce the complete post-image on *every* MongoDB write during this request.
// A separate append before or after the status write cannot satisfy the validator.
async function requireAtomicWrite(types, request, code) {
  const db = Order.db.db;
  const collMod = Order.collection.name;
  await db.command({ collMod, validator: {
    status: types.at(-1),
    $expr: { $eq: ["$events.type", types] },
  } });
  try {
    const response = await request.expect(code);
    privateResponse(response);
    const stored = await events(response.body.order._id);
    assert.deepEqual(stored.map(e => e.type), types);
    assert.equal(new Set(stored.map(e => String(e._id))).size, types.length);
    const latest = stored.at(-1);
    assert.ok(latest._id);
    assert.equal(latest.state, "pending");
    assert.equal(latest.attempts, 0);
    assert.ok(latest.createdAt instanceof Date);
    assert.ok(latest.nextAttemptAt instanceof Date && latest.nextAttemptAt <= new Date());
    return response.body.order._id;
  } finally {
    await db.command({ collMod, validator: {} });
  }
}

test("OR-01 checkout inserts placed with the order without contacting Meta", async () => {
  await Order.createCollection();
  await requireAtomicWrite(["placed"], fixture.checkout(), 201);
  assert.equal(fetch.mock.callCount(), 0);
});

for (const next of ["preparing", "delivered", "cancelled"]) {
  test(`OR-01 owner writes ${next} and its event atomically`, async () => {
    const id = await place(fixture);
    const types = ["placed"];
    if (next === "delivered") {
      await status(context.api, fixture.owner, id, "preparing").expect(200);
      types.push("preparing");
    }
    await requireAtomicWrite([...types, next], status(context.api, fixture.owner, id, next), 200);
  });
}

test("OR-01 customer cancel appends once in the same write, even on replay", async () => {
  const id = await place(fixture);
  await requireAtomicWrite(["placed", "cancelled"], cancel(id), 200);
  const stored = await events(id);
  privateResponse(await cancel(id).expect(200));
  assert.deepEqual(await events(id), stored);
});

test("T09 rejected checkout leaves no order or embedded event", async () => {
  await fixture.item.updateOne({ isAvailable: false });
  privateResponse(await fixture.checkout().expect(400));
  assert.equal(await Order.countDocuments(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("OR-01 rejected transitions leave all events unchanged", async () => {
  const id = await place(fixture);
  await status(context.api, fixture.owner, id, "preparing").expect(200);
  const stored = await events(id);
  privateResponse(await status(context.api, fixture.owner, id, "preparing").expect(400));
  privateResponse(await cancel(id).expect(409));
  assert.deepEqual(await events(id), stored);
});

test("OR-01 customer detail and both order lists hide stored events", async () => {
  const { customer, owner, restaurant } = fixture;
  const id = await place(fixture);
  assert.equal((await events(id)).length, 1);
  const detail = await as(context.api.get("/api/orders/" + id), customer).expect(200);
  assert.equal(detail.body.order._id, id);
  privateResponse(detail);
  for (const [url, actor] of [
    ["/api/orders/my", customer],
    [`/api/restaurants/${restaurant.id}/orders`, owner],
  ]) {
    const response = await as(context.api.get(url), actor).expect(200);
    assert.equal(response.body.orders[0]._id, id);
    privateResponse(response);
  }
});
