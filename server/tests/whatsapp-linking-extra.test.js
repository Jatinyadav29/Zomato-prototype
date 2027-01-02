const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { setup } = require("./helpers/setup");
const { createUser } = require("./helpers/fixtures");

const secret = "fictional-link-test-secret";
delete process.env.WA_DEMO_EMAILS;
if (process.env.TEST_NO_SECRET) delete process.env.WA_APP_SECRET;
else process.env.WA_APP_SECRET = secret;
process.env.WA_VERIFY_TOKEN = "fictional-link-verification-token";
process.env.WA_SEND_ENABLED = "false";
const context = setup();
const challenges = "/api/whatsapp/link-challenges";
const settings = "/api/users/me/whatsapp";
const phone = "+12025550123";
const other = "+12025550125";
let customer;

beforeEach(async () => {
  customer = await createUser("customer", "linker");
});

function request(user, method, path) {
  // Issue a fresh token even after advancing past the 15-minute JWT lifetime.
  const { generateAccessToken } = require("../src/utils/token");
  return context.api[method](path).auth(generateAccessToken(user), { type: "bearer" });
}

function issue(user, number = phone) {
  return request(user, "post", challenges).send({ phone: number });
}

async function start(user = customer, number = phone) {
  const { body } = await issue(user, number).expect(201);
  assert.deepEqual(Object.keys(body).sort(), ["challengeId", "code", "expiresAt"]);
  assert.ok(body.challengeId);
  assert.match(body.code, /^FH-[A-Z0-9]{6}$/);
  return body;
}

function confirm(user, challenge) {
  return request(user, "post", challenges + "/" + challenge.challengeId + "/confirm");
}

// Same Cloud API envelope and raw-byte signature as the T04/T05 fixtures.
function inbound(text, number = phone, id = "wamid." + randomUUID()) {
  const message = {
    id, type: "text", timestamp: String(Math.floor(Date.now() / 1000)),
    text: { body: String(text) },
  };
  if (number !== null) message.from = number.slice(1);
  const value = {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "12025550124", phone_number_id: "900001" },
    messages: [message],
  };
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "800001", changes: [{ field: "messages", value }] }],
  });
  const signature = createHmac("sha256", secret).update(raw).digest("hex");
  return context.api.post("/api/webhooks/whatsapp").type("json")
    .set("X-Hub-Signature-256", "sha256=" + signature).send(raw);
}

async function matched(user = customer, number = phone) {
  const challenge = await start(user, number);
  await inbound(challenge.code, number).expect(200);
  return challenge;
}

async function link(user = customer, number = phone) {
  const challenge = await matched(user, number);
  await confirm(user, challenge).expect(200);
  return challenge;
}

async function consent(orderUpdates, offers) {
  const { body } = await request(customer, "get", settings).expect(200);
  assert.equal(body.whatsapp.linked, true);
  assert.equal(body.whatsapp.orderUpdates, orderUpdates);
  assert.equal(body.whatsapp.offers, offers);
}

async function optIn() {
  await link();
  await request(customer, "patch", settings).send({ orderUpdates: true, offers: true }).expect(200);
  await consent(true, true);
}

// Load frozen configuration in a separate process, using this same test harness.
if (process.env.TEST_NO_SECRET) {
  for (const action of ["create", "confirm"]) {
    test("T06 missing app secret disables " + action, async () => {
      const req = action === "create" ? issue(customer)
        : confirm(customer, { challengeId: new mongoose.Types.ObjectId() });
      await req.expect(503);
    });
  }
} else {
  test("T06 both challenge routes return 503 without WA_APP_SECRET", async () => {
    const { execFileSync } = require("node:child_process");
    const env = { ...process.env, TEST_NO_SECRET: "1" };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ["--test", __filename], { env, encoding: "utf8" });
  });

  test("T08 failed STOP write returns 500 and the same event retries successfully", async t => {
    await optIn();
    const name = mongoose.model("WaBinding").collection.name;
    const proto = mongoose.mongo.Collection.prototype;
    let attempted = false;
    for (const method of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne",
      "findOneAndReplace", "bulkWrite"]) {
      const original = proto[method];
      t.mock.method(proto, method, async function (...args) {
        if (this.collectionName === name) {
          attempted = true;
          throw new Error("simulated consent write failure");
        }
        return original.apply(this, args);
      });
    }
    const stop = () => inbound("STOP", phone, "wamid.retry-stop");
    await stop().expect(500);
    assert.ok(attempted);
    t.mock.restoreAll();
    await consent(true, true);
    await stop().expect(200);
    await consent(false, false);
  });

  test("T08 switching numbers clears both opt-ins", async () => {
    await optIn();
    await link(customer, other);
    await consent(false, false);
  });

  test("T06 ordinary messages do not spend challenge attempts", async () => {
    const challenge = await start();
    for (const text of ["Hi", "Hello", "Hi", "FH-", "FH-12345", "Hi"]) {
      await inbound(text).expect(200);
    }
    const row = await mongoose.model("WaChallenge").findById(challenge.challengeId);
    assert.equal(row.attempts, 0);
    await inbound(challenge.code).expect(200);
    await confirm(customer, challenge).expect(200);
  });

  test("T08 STOP allows surrounding spaces", async () => {
    await optIn();
    await inbound("  stop  ").expect(200);
    await consent(false, false);
  });

  test("T08 partial PATCH preserves the omitted consent", async () => {
    await optIn();
    await request(customer, "patch", settings).send({ offers: false }).expect(200);
    await consent(true, false);
    await request(customer, "patch", settings).send({ offers: true }).expect(200);
    await request(customer, "patch", settings).send({ orderUpdates: false }).expect(200);
    await consent(false, true);
  });
}
