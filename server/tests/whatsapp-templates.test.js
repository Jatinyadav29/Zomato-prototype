const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createMenuItem } = require("./helpers/fixtures");
const {
  notifications, phone, linkedCheckout, place, status, cycle, fake, event,
} = require("./helpers/notifications");

const { context, fetch } = notifications();
let fixture;
beforeEach(async () => {
  fixture = await linkedCheckout(context.api);
});
afterEach(() => assert.equal(fetch.mock.callCount(), 0));

async function expectTemplate(id, type, ...extra) {
  const adapter = fake(async () => ({ providerId: "wamid." + type }));
  await cycle(adapter);
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 1);
  const [message] = adapter.send.mock.calls[0].arguments;
  const reference = "FH-" + id.slice(-8).toUpperCase();
  for (const text of message.body) assert.doesNotMatch(text, /[\r\n]|\bpaid\b|payment received/i);
  if (type === "placed") assert.doesNotMatch(message.body[3], /₹/);
  assert.deepEqual(message, {
    to: phone,
    template: "foodhub_order_" + type,
    language: "en",
    body: [reference, "Test Kitchen", ...extra],
    button: id,
  });
  assert.equal((await event(id, type)).state, "sent");
}

test("T09 receipt uses three lines, remaining count and numeric total without ₹", async () => {
  const { restaurant } = fixture;
  const items = [];
  for (const [name, price, quantity] of [
    ["Soup", 50, 2], ["Rice", 100, 1], ["Tea", 20, 1], ["Dal", 80, 1], ["Naan", 50, 3],
  ]) {
    const item = await createMenuItem(restaurant, { name, price });
    items.push({ menuItemId: item.id, quantity });
  }
  const id = await place(fixture, { items });
  await expectTemplate(id, "placed", "2 x Soup, 1 x Rice, 1 x Tea +2 more", "450", "Cash on delivery");
});

for (const [method, label] of [["upi", "UPI"], ["card", "Card"]]) {
  test(`OR-02 ${label} receipt has single-line variables and no paid wording`, async () => {
    await fixture.restaurant.updateOne({ name: "Test\r\nKitchen" });
    await fixture.item.updateOne({ name: "Masala\nDosa" });
    const id = await place(fixture, { paymentMethod: method });
    await expectTemplate(id, "placed", "1 x Masala Dosa", "80", label);
  });
}

for (const last of ["delivered", "cancelled"]) {
  test(`OR-03 preparing and ${last} each send only reference, restaurant and button`, async () => {
    const id = await place(fixture);
    await expectTemplate(id, "placed", "1 x Dosa", "80", "Cash on delivery");
    for (const next of ["preparing", last]) {
      await status(context.api, fixture.owner, id, next).expect(200);
      await expectTemplate(id, next);
    }
  });
}
