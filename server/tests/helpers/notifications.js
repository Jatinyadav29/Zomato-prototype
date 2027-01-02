const { after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { Types } = require("mongoose");
const { setup } = require("./setup");
const { checkoutFixture } = require("./fixtures");
const { changePhone, changeConsent } = require("../../src/services/whatsapp-bindings");
const Order = require("../../src/models/order.model");

const phone = "+12025550123";
const secret = "fictional-notification-secret";

function notifications({ enabled = true, mode = "test" } = {}) {
  Object.assign(process.env, {
    WA_APP_SECRET: secret,
    WA_VERIFY_TOKEN: "fictional-verify",
    WA_SEND_ENABLED: String(enabled),
    WA_ALLOWED_RECIPIENTS: "+12025550122," + phone,
    WA_ACCESS_TOKEN: "fictional-access",
    WA_PHONE_NUMBER_ID: "123456789",
    WA_GRAPH_VERSION: "v23.0",
  });
  if (mode === null) delete process.env.WA_MODE;
  else process.env.WA_MODE = mode;

  // Install before app startup, including for adapters that capture fetch on import.
  const fetch = mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network call");
  });
  after(() => fetch.mock.restore());
  beforeEach(() => fetch.mock.resetCalls());
  return { fetch, context: setup() };
}

async function link(customer, number = phone) {
  await changePhone(customer._id, number);
  await changeConsent({ user: customer._id }, { orderUpdates: true }, "website");
}

async function linkedCheckout(api) {
  const fixture = await checkoutFixture(api);
  await link(fixture.customer);
  return fixture;
}

async function place(fixture, overrides) {
  const { body } = await fixture.checkout(overrides).expect(201);
  return body.order._id;
}

function as(request, actor) {
  const { generateAccessToken } = require("../../src/utils/token");
  return request.auth(generateAccessToken(actor), { type: "bearer" });
}

function status(api, owner, id, status) {
  return as(api.patch(`/api/orders/${id}/status`), owner).send({ status });
}

function webhook(api, value) {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: "messages", value }] }] });
  const signature = createHmac("sha256", secret).update(raw).digest("hex");
  return api.post("/api/webhooks/whatsapp").type("json")
    .set("X-Hub-Signature-256", "sha256=" + signature).send(raw);
}

async function events(id) {
  // Read MongoDB directly even when the model hides events by default.
  const order = await Order.collection.findOne({ _id: new Types.ObjectId(id) });
  assert.ok(Array.isArray(order.events), "expected persisted order.events");
  return order.events;
}

async function event(id, type = "placed") {
  const matches = (await events(id)).filter(item => item.type === type);
  assert.equal(matches.length, 1, "expected exactly one " + type + " event");
  return matches[0];
}

function fake(send = async () => ({ providerId: "wamid.test" })) {
  return { send: mock.fn(send) };
}

function cycle(adapter) {
  const { processDueEvents } = require("../../src/services/whatsapp-dispatcher");
  return adapter ? processDueEvents({ adapter }) : processDueEvents();
}

module.exports = {
  notifications, phone, link, linkedCheckout, place, as, status, webhook, events, event, fake, cycle,
};
