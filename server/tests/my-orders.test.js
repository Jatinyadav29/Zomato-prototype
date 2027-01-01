const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./helpers/setup");
const { createUser } = require("./helpers/fixtures");
const { orderFixture } = require("./helpers/orders");

const context = setup();
let fixture;

beforeEach(async () => {
  fixture = await orderFixture();
});

async function myOrders(query = {}, customer = fixture.customer) {
  const { generateAccessToken } = require("../src/utils/token");
  const { body } = await context.api.get("/api/orders/my")
    .auth(generateAccessToken(customer), { type: "bearer" })
    .query(query)
    .expect(200);
  return body;
}

function ids(body) {
  return body.orders.map(order => order._id);
}

async function datedOrders(days) {
  const orders = [];
  for (const day of days) {
    orders.push(await fixture.createOrder({ createdAt: new Date(Date.UTC(2026, 0, day)) }));
  }
  return orders;
}

test("B30 each customer sees and counts only their own orders", async () => {
  const other = await createUser("customer", "other");
  const first = await fixture.createOrder();
  const second = await fixture.createOrder({ customer: other._id });
  for (const [customer, order] of [[fixture.customer, first], [other, second]]) {
    const body = await myOrders({}, customer);
    assert.deepEqual(ids(body), [order.id]);
    assert.equal(body.total, 1);
  }
});

test("B31 includes orders in all four states", async () => {
  const statuses = ["cancelled", "delivered", "placed", "preparing"];
  for (const status of statuses) await fixture.createOrder({ status });
  const { orders } = await myOrders();
  assert.deepEqual(orders.map(order => order.status).sort(), statuses);
});

test("B32 sorts newest first by createdAt regardless of insertion order", async () => {
  const [middle, newest, oldest] = await datedOrders([2, 3, 1]);
  assert.deepEqual(ids(await myOrders()), [newest.id, middle.id, oldest.id]);
});

test("B33 populates the restaurant ID, name, city and area", async () => {
  await fixture.createOrder();
  const { orders } = await myOrders();
  const { id, name, city, area } = fixture.restaurant;
  assert.deepEqual(orders[0].restaurant, { _id: id, name, city, area });
});

test("B34 defaults to the first page of ten orders", async () => {
  const orders = await datedOrders(Array.from({ length: 11 }, (_, i) => i + 1));
  const body = await myOrders();
  assert.equal(body.page, 1);
  assert.equal(body.limit, 10);
  assert.deepEqual(ids(body), orders.slice(1).reverse().map(order => order.id));
});

test("B35 explicit pagination returns the correct records, total and page count", async () => {
  const [first, second, third] = await datedOrders([1, 2, 3, 4, 5]);
  const body = await myOrders({ page: 2, limit: 2 });
  assert.equal(body.page, 2);
  assert.equal(body.limit, 2);
  assert.equal(body.total, 5);
  assert.equal(body.totalPages, 3);
  assert.deepEqual(ids(body), [third.id, second.id]);
  assert.deepEqual(ids(await myOrders({ page: 3, limit: 2 })), [first.id]);
});

test("B36 applies pagination defaults and clamps limits to 1 through 50", async () => {
  for (const [page, limit, expectedPage, expectedLimit] of [
    ["bad", "bad", 1, 10],
    [0, 0, 1, 10],
    [-3, -5, 1, 1],
    [2, 50, 2, 50],
    [3, 51, 3, 50],
  ]) {
    const body = await myOrders({ page, limit });
    assert.equal(body.page, expectedPage);
    assert.equal(body.limit, expectedLimit);
  }
});

test("B37 a customer with no orders gets an empty list and zero totals", async () => {
  const other = await createUser("customer", "other");
  await fixture.createOrder({ customer: other._id });
  const body = await myOrders();
  assert.deepEqual(body.orders, []);
  assert.equal(body.total, 0);
  assert.equal(body.totalPages, 0);
});

test("B38 returns the existing My orders response structure", async () => {
  await fixture.createOrder();
  const body = await myOrders();
  assert.deepEqual(Object.keys(body).sort(), ["limit", "orders", "page", "total", "totalPages"]);
  assert.ok(Array.isArray(body.orders));
  for (const key of ["page", "limit", "total", "totalPages"]) {
    assert.ok(Number.isInteger(body[key]), key);
  }
});
