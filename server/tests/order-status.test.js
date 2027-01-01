const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const Order = require("../src/models/order.model");
const { setup } = require("./helpers/setup");
const { createUser } = require("./helpers/fixtures");
const { orderFixture } = require("./helpers/orders");

const redis = { status: "ready", async scan() { return ["0", []]; }, del() {} };
const context = setup({ redis });
let fixture;

beforeEach(async () => {
  fixture = await orderFixture();
});

function update(id, status, owner = fixture.owner) {
  const { generateAccessToken } = require("../src/utils/token");
  return context.api.patch(`/api/orders/${id}/status`)
    .auth(generateAccessToken(owner), { type: "bearer" })
    .send({ status });
}

for (const [id, from, to] of [
  ["B18", "placed", "preparing"],
  ["B19", "placed", "cancelled"],
  ["B20", "preparing", "delivered"],
  ["B21", "preparing", "cancelled"],
]) {
  test(`${id} owner changes ${from} to ${to}`, async () => {
    const order = await fixture.createOrder({ status: from });
    const { body } = await update(order.id, to).expect(200);
    assert.equal(body.order._id, order.id);
    assert.equal(body.order.status, to);
    assert.equal((await Order.findById(order.id)).status, to);
  });
}

async function expectRejected(order, status, code = 400, owner) {
  await update(order.id, status, owner).expect(code);
  assert.equal((await Order.findById(order.id)).status, order.status);
}

test("B22 rejects placed to delivered", async () => {
  await expectRejected(await fixture.createOrder(), "delivered");
});

test("B23 delivered and cancelled orders cannot change state", async () => {
  for (const status of ["delivered", "cancelled"]) {
    const order = await fixture.createOrder({ status });
    for (const next of ["placed", "preparing", "delivered", "cancelled"]) {
      if (next !== status) await expectRejected(order, next);
    }
  }
});

test("B24 rejects unchanged, unknown and missing statuses", async () => {
  const order = await fixture.createOrder();
  for (const status of ["placed", "unknown", undefined]) {
    await expectRejected(order, status);
  }
});

test("B25 another owner cannot change the order", async () => {
  const other = await createUser("owner", "other");
  await expectRejected(await fixture.createOrder(), "preparing", 403, other);
});

test("B26 returns 404 for a missing order or restaurant", async () => {
  await update(new Types.ObjectId().toString(), "preparing").expect(404);
  const orphan = await fixture.createOrder({ restaurant: new Types.ObjectId() });
  await expectRejected(orphan, "preparing", 404);
});

test("B27 a competing cancellation wins and stale delivery returns 409", async (t) => {
  const order = await fixture.createOrder({ status: "preparing" });
  const original = Order.findOneAndUpdate;
  // Commit the competing write after validation, then execute the real conditional update.
  const write = t.mock.method(Order, "findOneAndUpdate", async function (...args) {
    const result = await Order.updateOne(
      { _id: order._id, status: "preparing" },
      { $set: { status: "cancelled" } },
    );
    assert.equal(result.modifiedCount, 1);
    return original.apply(this, args);
  });

  await update(order.id, "delivered").expect(409);
  assert.equal(write.mock.callCount(), 1);
  assert.equal((await Order.findById(order.id)).status, "cancelled");
});

test("B28 a rejected reversal leaves the persisted order unchanged", async () => {
  const order = await fixture.createOrder({ status: "preparing" });
  const before = await Order.findById(order.id).lean();
  await update(order.id, "placed").expect(400);
  assert.deepEqual(await Order.findById(order.id).lean(), before);
});

test("B29 returns the updated order and clears the restaurant's order caches", async (t) => {
  const order = await fixture.createOrder();
  const id = fixture.restaurant.id;
  const patterns = [
    `cache:/api/restaurants/${id}/revenue*`,
    `cache:/api/restaurants/${id}/top-customers*`,
    `cache:/api/analytics/restaurants/${id}/*`,
  ];
  const scan = t.mock.method(redis, "scan", async (_, match, pattern) => {
    return ["0", [pattern.replace("*", "example")]];
  });
  const del = t.mock.method(redis, "del");

  const { body } = await update(order.id, "preparing").expect(200);
  assert.deepEqual(Object.keys(body), ["order"]);
  assert.equal(body.order._id, order.id);
  assert.equal(body.order.status, "preparing");
  assert.deepEqual(scan.mock.calls.map(c => c.arguments[2]).sort(), patterns.sort());
  assert.ok(scan.mock.calls.every(c => c.arguments[1] === "MATCH"));
  assert.deepEqual(del.mock.calls.flatMap(c => c.arguments).sort(),
    patterns.map(pattern => pattern.replace("*", "example")).sort());
});
