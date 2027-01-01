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

function as(request, user) {
  if (!user) return request;
  const { generateAccessToken } = require("../src/utils/token");
  return request.auth(generateAccessToken(user), { type: "bearer" });
}

function detail(id, user = fixture.customer) {
  return as(context.api.get(`/api/orders/${id}`), user);
}

function cancel(id, user = fixture.customer, reason = "changed_mind") {
  return as(context.api.patch(`/api/orders/${id}/cancel`), user).send({ reason });
}

function ownerStatus(id, status) {
  return as(context.api.patch(`/api/orders/${id}/status`), fixture.owner).send({ status });
}

async function expectUnchanged(order, request, status) {
  const before = await Order.findById(order.id).lean();
  const response = await request.expect(status);
  assert.deepEqual(await Order.findById(order.id).lean(), before);
  return response.body;
}

for (const [method, request] of [["GET", detail], ["PATCH cancel", cancel]]) {
  test(`T01 ${method} requires login`, async () => {
    const order = await fixture.createOrder();
    await expectUnchanged(order, request(order.id, null), 401);
  });

  test(`T01 ${method} rejects the restaurant owner`, async () => {
    const order = await fixture.createOrder();
    await expectUnchanged(order, request(order.id, fixture.owner), 403);
  });

  test(`T01 ${method} hides another customer's order`, async () => {
    const order = await fixture.createOrder();
    const stranger = await createUser("customer", "stranger");
    const body = await expectUnchanged(order, request(order.id, stranger), 404);
    assert.deepEqual(body, { message: "Order not found" });
  });

  test(`T01 ${method} reports a missing order`, async () => {
    const { body } = await request(new Types.ObjectId()).expect(404);
    assert.deepEqual(body, { message: "Order not found" });
  });
}

test("T01 GET order details returns the same restaurant fields as My orders", async () => {
  const order = await fixture.createOrder();
  const { restaurant } = fixture;
  const { body } = await detail(order.id).expect(200);
  assert.deepEqual(body.order.restaurant, {
    _id: restaurant.id,
    name: restaurant.name,
    area: restaurant.area,
    city: restaurant.city,
  });
});

for (const status of ["placed", "preparing", "delivered", "cancelled"]) {
  test(`T01/T02 GET and refresh show actions without changing a ${status} order`, async () => {
    const order = await fixture.createOrder({ status });
    for (let visit = 0; visit < 2; visit++) {
      const body = await expectUnchanged(order, detail(order.id), 200);
      assert.deepEqual(Object.keys(body), ["order"]);
      assert.equal(body.order._id, order.id);
      assert.equal(body.order.status, status);
      assert.deepEqual(body.order.allowedActions, status === "placed" ? ["cancel"] : []);
    }
  });
}

for (const reason of [undefined, "unknown", ["other"]]) {
  test(`T02 rejects invalid reason ${JSON.stringify(reason)}`, async () => {
    const order = await fixture.createOrder();
    const request = as(context.api.patch(`/api/orders/${order.id}/cancel`), fixture.customer);
    await expectUnchanged(order, request.send({ reason }), 400);
  });
}

for (const status of ["preparing", "delivered", "cancelled"]) {
  test(`T02 rejects customer cancellation after owner reaches ${status}`, async () => {
    const order = await fixture.createOrder();
    if (status === "delivered") await ownerStatus(order.id, "preparing").expect(200);
    await ownerStatus(order.id, status).expect(200);
    await expectUnchanged(order, cancel(order.id), 409);
  });
}

for (const winner of ["customer", "owner"]) {
  test(`T02 ${winner} wins cancel vs preparing and the stale request gets 409`, async (t) => {
    const order = await fixture.createOrder();
    const customer = () => cancel(order.id);
    const owner = () => ownerStatus(order.id, "preparing");
    const [first, stale] = winner === "customer" ? [customer, owner] : [owner, customer];

    // Let the competing API request finish just before MongoDB applies the stale write.
    const original = Order.collection.findOneAndUpdate;
    let competing;
    const filters = [];
    t.mock.method(Order.collection, "findOneAndUpdate", async function (...args) {
      filters.push(args[0]);
      if (filters.length === 1) competing = await first();
      return original.apply(this, args);
    });

    const response = await stale();
    if (competing) assert.equal(competing.status, 200, competing.text);
    assert.equal(response.status, 409, response.text);
    assert.ok(competing, "expected a competing request at the conditional write");
    assert.equal(filters.length, 2);
    const customerFilter = filters[winner === "customer" ? 1 : 0];
    assert.equal(String(customerFilter._id), order.id);
    assert.equal(String(customerFilter.customer), fixture.customer.id);
    assert.equal(customerFilter.status, "placed");
    const stored = await Order.findById(order.id).lean();
    const status = winner === "customer" ? "cancelled" : "preparing";
    assert.equal(competing.body.order.status, status);
    assert.equal(stored.status, status);
    if (winner === "customer") assert.equal(stored.cancelledBy, "customer");
    else assert.ok(!stored.cancelledBy && !stored.cancelReason && !stored.cancelledAt);
  });
}

for (const reason of ["changed_mind", "ordered_by_mistake", "taking_too_long", "other"]) {
  test(`T03 customer cancellation stores actor, time and ${reason}`, async () => {
    const order = await fixture.createOrder();
    const start = Date.now();
    const { body } = await cancel(order.id, fixture.customer, reason).expect(200);
    assert.deepEqual(Object.keys(body), ["order"]);
    assert.equal(body.order._id, order.id);
    assert.equal(body.order.status, "cancelled");
    const stored = await Order.findById(order.id).lean();
    assert.equal(stored.status, "cancelled");
    assert.equal(stored.cancelledBy, "customer");
    assert.equal(stored.cancelReason, reason);
    assert.ok(stored.cancelledAt instanceof Date);
    assert.ok(stored.cancelledAt >= start && stored.cancelledAt <= Date.now());
  });
}

for (const status of ["placed", "preparing"]) {
  test(`T03 owner cancellation from ${status} stores the owner actor`, async () => {
    const order = await fixture.createOrder({ status });
    await ownerStatus(order.id, "cancelled").expect(200);
    const stored = await Order.findById(order.id).lean();
    assert.equal(stored.status, "cancelled");
    assert.equal(stored.cancelledBy, "owner");
  });
}

test("T03 stale customer cancel returns the winning customer cancellation unchanged", async (t) => {
  const order = await fixture.createOrder();
  const winner = {
    status: "cancelled",
    cancelledBy: "customer",
    cancelReason: "taking_too_long",
    cancelledAt: new Date("2026-12-01T10:00:00.000Z"),
  };
  const scan = t.mock.method(redis, "scan");
  const original = Order.collection.findOneAndUpdate;
  // Commit the second cancellation before letting the first conditional write run.
  const write = t.mock.method(Order.collection, "findOneAndUpdate", async function (...args) {
    const result = await Order.collection.updateOne(
      { _id: order._id, customer: fixture.customer._id, status: "placed" },
      { $set: winner },
    );
    assert.equal(result.modifiedCount, 1);
    return original.apply(this, args);
  });

  const { body } = await cancel(order.id, fixture.customer, "changed_mind").expect(200);
  assert.equal(write.mock.callCount(), 1);
  const stored = await Order.findById(order.id).lean();
  assert.deepEqual(stored, { ...order.toObject(), ...winner });
  assert.deepEqual(body, { order: JSON.parse(JSON.stringify(stored)) });
  assert.equal(scan.mock.callCount(), 0);
});

test("T03 clears order caches once and returns the first result on retry", async (t) => {
  const order = await fixture.createOrder();
  const id = fixture.restaurant.id;
  const patterns = [
    `cache:/api/restaurants/${id}/revenue*`,
    `cache:/api/restaurants/${id}/top-customers*`,
    `cache:/api/analytics/restaurants/${id}/*`,
  ].sort();
  const scan = t.mock.method(redis, "scan", async (_, match, pattern) =>
    ["0", [pattern.replace("*", "example")]]);
  const del = t.mock.method(redis, "del");

  const first = await cancel(order.id).expect(200);
  const stored = await Order.findById(order.id).lean();
  assert.equal(stored.cancelReason, "changed_mind");
  assert.deepEqual(scan.mock.calls.map(c => c.arguments[2]).sort(), patterns);
  assert.ok(scan.mock.calls.every(c => c.arguments[1] === "MATCH"));
  assert.deepEqual(del.mock.calls.flatMap(c => c.arguments).sort(),
    patterns.map(pattern => pattern.replace("*", "example")));

  for (const reason of ["changed_mind", "other"]) {
    const retry = await cancel(order.id, fixture.customer, reason).expect(200);
    assert.deepEqual(retry.body, first.body);
    assert.deepEqual(await Order.findById(order.id).lean(), stored);
  }
  assert.equal(scan.mock.callCount(), patterns.length);
  assert.equal(del.mock.callCount(), patterns.length);
});
