const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./helpers/setup");
const { orderFixture } = require("./helpers/orders");

const context = setup();

test("B72 malformed ObjectId returns 400 without echoing the input", async () => {
  await context.api.get("/api/restaurants/not-an-object-id")
    .expect(400, { message: "Invalid _id" });
});

test("B73 malformed JSON returns the existing 400 response", async () => {
  await context.api.post("/api/reviews")
    .type("json")
    .send('{"rating":')
    .expect(400, { message: "Invalid JSON body" });
});

test("B74 schema validation returns 400 with a message and field errors", async () => {
  const { generateAccessToken } = require("../src/utils/token");
  const { customer, createOrder } = await orderFixture();
  const order = await createOrder({ status: "delivered" });
  const { body } = await context.api.post("/api/reviews")
    .auth(generateAccessToken(customer), { type: "bearer" })
    .send({ orderId: order.id, rating: 5, comment: "x".repeat(1001) })
    .expect(400);

  assert.deepEqual(Object.keys(body).sort(), ["errors", "message"]);
  assert.equal(body.message, "Validation failed");
  assert.ok(Array.isArray(body.errors));
  assert.equal(body.errors.length, 1);
  assert.match(body.errors[0], /comment/);
});

test("B75 unknown API route returns 404 with the method and original URL", async () => {
  await context.api.get("/api/unknown?example=1")
    .expect(404, { message: "Route not found: GET /api/unknown?example=1" });
});

test("B76 health reports MongoDB up and Redis disabled", async () => {
  const { body } = await context.api.get("/health").expect(200);
  assert.equal(body.status, "ok");
  assert.equal(body.mongodb, "up");
  assert.equal(body.redis, "disabled");
});
