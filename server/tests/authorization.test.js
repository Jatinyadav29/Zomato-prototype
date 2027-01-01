const { test } = require("node:test");
const { setup } = require("./helpers/setup");
const { orderFixture } = require("./helpers/orders");

const context = setup();

function customerRoutes(order) {
  return [
    ["post", "/api/orders", {
      restaurantId: order.restaurant.toString(),
      items: [{ menuItemId: order.items[0].menuItem.toString(), quantity: 1 }],
    }],
    ["get", "/api/orders/my"],
    ["post", "/api/reviews", { orderId: order.id, rating: 5 }],
  ];
}

test("B68 protected order and review routes reject signed-out requests", async () => {
  const { createOrder } = await orderFixture();
  const order = await createOrder({ status: "delivered" });
  const routes = [
    ...customerRoutes(order),
    ["patch", `/api/orders/${order.id}/status`, { status: "preparing" }],
    ["get", `/api/restaurants/${order.restaurant}/orders`],
  ];
  for (const [method, path, body] of routes) {
    await context.api[method](path).send(body).expect(401, { message: "Access token missing" });
  }
});

test("B69 owners cannot check out, list My orders or create reviews", async () => {
  const { generateAccessToken } = require("../src/utils/token");
  const { owner, createOrder } = await orderFixture();
  const order = await createOrder({ status: "delivered" });
  for (const [method, path, body] of customerRoutes(order)) {
    await context.api[method](path).auth(generateAccessToken(owner), { type: "bearer" })
      .send(body).expect(403, { message: "You are not allowed to do this" });
  }
});

test("B70 customers cannot update order status", async () => {
  const { generateAccessToken } = require("../src/utils/token");
  const { customer, createOrder } = await orderFixture();
  const order = await createOrder();
  await context.api.patch(`/api/orders/${order.id}/status`)
    .auth(generateAccessToken(customer), { type: "bearer" })
    .send({ status: "preparing" }).expect(403, { message: "You are not allowed to do this" });
});
