const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const Review = require("../src/models/review.model");
const { setup } = require("./helpers/setup");
const { createUser } = require("./helpers/fixtures");
const { orderFixture } = require("./helpers/orders");

const redis = { status: "ready", async scan() { return ["0", []]; }, del() {} };
const context = setup({ redis });
let fixture;
let order;

beforeEach(async () => {
  fixture = await orderFixture();
  order = await fixture.createOrder({ status: "delivered" });
});

function review(overrides = {}, customer = fixture.customer) {
  const { generateAccessToken } = require("../src/utils/token");
  return context.api.post("/api/reviews")
    .auth(generateAccessToken(customer), { type: "bearer" })
    .send({ orderId: order.id, rating: 4, ...overrides });
}

async function expectRejected(overrides, status, customer) {
  const count = await Review.countDocuments();
  const { body } = await review(overrides, customer).expect(status);
  assert.equal(await Review.countDocuments(), count);
  return body;
}

test("B39 returns and persists a review linked to the customer, restaurant and delivered order", async () => {
  const { body } = await review().expect(201);
  assert.deepEqual(Object.keys(body), ["review"]);
  const saved = await Review.findById(body.review._id);
  for (const record of [body.review, saved]) {
    assert.equal(record.customer.toString(), fixture.customer.id);
    assert.equal(record.restaurant.toString(), fixture.restaurant.id);
    assert.equal(record.order.toString(), order.id);
    assert.equal(record.rating, 4);
  }
});

test("B40 accepts every integer rating from 1 through 5", async () => {
  for (const rating of [1, 2, 3, 4, 5]) {
    const delivered = await fixture.createOrder({ status: "delivered" });
    const { body } = await review({ orderId: delivered.id, rating }).expect(201);
    assert.equal(body.review.rating, rating);
  }
});

test("B41 rejects out-of-range, fractional, string and missing ratings", async () => {
  for (const rating of [0, 6, 2.5, "4", undefined]) {
    await expectRejected({ rating }, 400);
  }
});

test("B42 requires an order ID", async () => {
  await expectRejected({ orderId: undefined }, 400);
});

test("B43 returns 404 for a nonexistent order", async () => {
  await expectRejected({ orderId: new Types.ObjectId().toString() }, 404);
});

test("B44 rejects a review from another customer", async () => {
  const other = await createUser("customer", "other");
  await expectRejected({}, 403, other);
});

test("B45 rejects placed, preparing and cancelled orders", async () => {
  for (const status of ["placed", "preparing", "cancelled"]) {
    const pending = await fixture.createOrder({ status });
    await expectRejected({ orderId: pending.id }, 400);
  }
});

test("B46 a second review of the same order returns 409 and preserves the first", async () => {
  const { body } = await review({ rating: 5 }).expect(201);
  await expectRejected({ rating: 1 }, 409);
  const saved = await Review.findById(body.review._id);
  assert.equal(saved.rating, 5);
});

test("B47 defaults an omitted comment to empty and trims padded comments", async () => {
  const first = await review().expect(201);
  assert.equal(first.body.review.comment, "");
  const second = await fixture.createOrder({ status: "delivered" });
  const { body } = await review({ orderId: second.id, comment: "  Great food!  " }).expect(201);
  assert.equal(body.review.comment, "Great food!");
});

test("B48 a 1001-character comment triggers schema validation", async () => {
  const body = await expectRejected({ comment: "x".repeat(1001) }, 400);
  assert.equal(body.message, "Validation failed");
  assert.ok(Array.isArray(body.errors));
  assert.match(body.errors[0], /comment/);
});

test("B49 clears the restaurant's review and ratings caches", async (t) => {
  const id = fixture.restaurant.id;
  const patterns = [
    `cache:/api/restaurants/${id}/reviews*`,
    `cache:/api/analytics/restaurants/${id}/ratings*`,
  ];
  const scan = t.mock.method(redis, "scan", async (_, match, pattern) => {
    return ["0", [pattern.replace("*", "?page=1")]];
  });
  const del = t.mock.method(redis, "del");

  await review().expect(201);
  assert.deepEqual(scan.mock.calls.map(c => c.arguments[2]).sort(), patterns.sort());
  assert.ok(scan.mock.calls.every(c => c.arguments[1] === "MATCH"));
  assert.deepEqual(del.mock.calls.flatMap(c => c.arguments).sort(),
    patterns.map(pattern => pattern.replace("*", "?page=1")).sort());
});

test("B50 a rejected review adds nothing and leaves existing reviews unchanged", async () => {
  await review().expect(201);
  const before = await Review.find().lean();
  assert.equal(before.length, 1);
  const cancelled = await fixture.createOrder({ status: "cancelled" });
  await expectRejected({ orderId: cancelled.id }, 400);
  assert.deepEqual(await Review.find().lean(), before);
});
