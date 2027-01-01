const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { setup } = require("./helpers/setup");
const { checkoutFixture, createMenuItem, createRestaurant } = require("./helpers/fixtures");
const Order = require("../src/models/order.model");

const context = setup();
let fixture;
beforeEach(async () => {
  fixture = await checkoutFixture(context.api);
});

async function expectRejected(overrides, status = 400) {
  await fixture.checkout(overrides).expect(status);
  assert.equal(await Order.countDocuments(), 0);
}

test("B01 returns and persists a placed order for the customer", async () => {
  const { body } = await fixture.checkout().expect(201);
  assert.deepEqual(Object.keys(body), ["order"]);
  assert.equal(body.order.status, "placed");
  const order = await Order.findById(body.order._id);
  assert.equal(order.status, "placed");
  assert.equal(order.customer.toString(), fixture.customer.id);
  assert.equal(order.restaurant.toString(), fixture.restaurant.id);
});

test("B02 accepts checkout without phone or consent", async () => {
  await fixture.checkout({ paymentMethod: "upi" }).expect(201);
});

test("B03 ignores client-supplied item names, prices and totals", async () => {
  const { body: { order } } = await fixture.checkout({
    items: [{ ...fixture.line, name: "Fake", price: 1 }],
    totalAmount: 1,
  }).expect(201);
  assert.equal(order.items[0].name, fixture.item.name);
  assert.equal(order.items[0].price, fixture.item.price);
  assert.equal(order.totalAmount, fixture.item.price);
  const saved = await Order.findById(order._id);
  assert.equal(saved.items[0].name, fixture.item.name);
  assert.equal(saved.items[0].price, fixture.item.price);
});

test("B04 totals multiple menu items and quantities", async () => {
  const tea = await createMenuItem(fixture.restaurant, { name: "Tea", price: 25 });
  const { body } = await fixture.checkout({
    items: [{ ...fixture.line, quantity: 2 }, { menuItemId: tea.id, quantity: 3 }],
  }).expect(201);
  assert.equal(body.order.totalAmount, 235);
});

test("B05 menu edits preserve the original order snapshot", async () => {
  const { body } = await fixture.checkout().expect(201);
  await fixture.item.updateOne({ name: "Special", price: 150 });
  const saved = await Order.findById(body.order._id);
  assert.equal(saved.items[0].name, "Dosa");
  assert.equal(saved.items[0].price, 80);
  assert.equal(saved.totalAmount, 80);
});

test("B06 defaults to cod when payment method is omitted", async () => {
  const { body } = await fixture.checkout().expect(201);
  assert.equal(body.order.paymentMethod, "cod");
});

test("B07 accepts upi, card and cod", async () => {
  for (const paymentMethod of ["upi", "card", "cod"]) {
    const { body } = await fixture.checkout({ paymentMethod }).expect(201);
    assert.equal(body.order.paymentMethod, paymentMethod);
  }
});

test("B08 rejects unsupported payment methods", async () => {
  await expectRejected({ paymentMethod: "cheque" });
});

test("B09 rejects missing restaurant ID and missing or empty items", async () => {
  await expectRejected({ restaurantId: undefined });
  await expectRejected({ items: undefined });
  await expectRejected({ items: [] });
});

test("B10 accepts 50 lines and rejects 51 even for repeated IDs", async () => {
  await expectRejected({ items: Array(51).fill(fixture.line) });
  const { body } = await fixture.checkout({ items: Array(50).fill(fixture.line) }).expect(201);
  assert.equal(body.order.items.length, 50);
});

test("B11 requires integer quantities from 1 through 20", async () => {
  for (const quantity of [0, 21, 1.5, "2"]) {
    await expectRejected({ items: [{ ...fixture.line, quantity }] });
  }
  for (const quantity of [1, 20]) {
    const { body } = await fixture.checkout({
      items: [{ ...fixture.line, quantity }],
    }).expect(201);
    assert.equal(body.order.items[0].quantity, quantity);
  }
});

test("B12 returns 404 for a nonexistent restaurant", async () => {
  await expectRejected({ restaurantId: new Types.ObjectId().toString() }, 404);
});

test("B13 rejects checkout at a closed restaurant", async () => {
  await fixture.restaurant.updateOne({ isOpen: false });
  await expectRejected({});
});

test("B14 rejects nonexistent, unavailable and other restaurants' items", async () => {
  const unavailable = await createMenuItem(fixture.restaurant, { isAvailable: false });
  const other = await createRestaurant(fixture.owner, { name: "Other Kitchen" });
  const foreign = await createMenuItem(other);
  for (const menuItemId of [new Types.ObjectId().toString(), unavailable.id, foreign.id]) {
    await expectRejected({ items: [{ menuItemId, quantity: 1 }] });
  }
});

test("B15 a rejected line prevents persistence of the entire order", async () => {
  const unavailable = await createMenuItem(fixture.restaurant, { isAvailable: false });
  await expectRejected({ items: [fixture.line, { menuItemId: unavailable.id, quantity: 1 }] });
});

test("B16 checkout succeeds with Redis disabled", async () => {
  assert.equal(require("../src/config/redis"), null);
  await fixture.checkout().expect(201);
});
