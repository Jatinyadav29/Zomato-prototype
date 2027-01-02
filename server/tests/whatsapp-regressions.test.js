const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHmac } = require("node:crypto");
const mongoose = require("mongoose");
const { setup } = require("./helpers/setup");
const { createUser } = require("./helpers/fixtures");
const { WaBinding, WaPhone } = require("../src/models/waBinding.model");
const { WaChallenge } = require("../src/models/waChallenge.model");

const secret = "fictional-regression-secret";
const unconfigured = process.env.TEST_WA_UNCONFIGURED === "1";
if (unconfigured) delete process.env.WA_APP_SECRET;
else process.env.WA_APP_SECRET = secret;
process.env.WA_VERIFY_TOKEN = "fictional-regression-token";
process.env.WA_SEND_ENABLED = "false";
const context = setup();
const base = "/api/whatsapp/link-challenges";
const settings = "/api/users/me/whatsapp";
const webhook = "/api/webhooks/whatsapp";
const phone = "+12025550123";
let user;

beforeEach(async () => {
  user = await createUser("customer");
});

function request(method, url, actor = user) {
  const { generateAccessToken } = require("../src/utils/token");
  return context.api[method](url).auth(generateAccessToken(actor), { type: "bearer" });
}

function issue() {
  return request("post", base).send({ phone });
}

async function challenge(matched = false) {
  const { body } = await issue().expect(201);
  if (matched) await WaChallenge.updateOne({ _id: body.challengeId }, { matchedAt: new Date() });
  return body;
}

function confirm(id) {
  return request("post", base + "/" + id + "/confirm");
}

function signed(raw) {
  const signature = createHmac("sha256", secret).update(raw).digest("hex");
  return context.api.post(webhook).type("json").set("X-Hub-Signature-256", "sha256=" + signature).send(raw);
}

function check(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.type, "application/json");
  assert.deepEqual(Object.keys(response.body), ["message"]);
  const { message } = response.body;
  assert.equal(typeof message, "string");
  assert.ok(message.trim().length > 5);
  assert.doesNotMatch(message, /12025550123|FH-[A-Z0-9]{6}|fictional-|private-document|MongoServerError|E11000/);
}

if (unconfigured) {
  test("503 JSON for disabled linking and webhook", async () => {
    check(await issue(), 503);
    check(await confirm(new mongoose.Types.ObjectId()), 503);
    check(await context.api.get(webhook), 503);
    check(await context.api.post(webhook), 503);
  });
} else {
  test("503 JSON with missing WhatsApp secret in fresh config", () => {
    const env = { ...process.env, TEST_WA_UNCONFIGURED: "1" };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ["--test", __filename], { env });
  });

  test("400 JSON for invalid phone and invalid consent", async () => {
    check(await request("post", base).send({ phone: "FH-123456" }), 400);
    check(await request("patch", settings).send({ offers: 42 }), 400);
  });

  test("401 and 403 JSON for session and role errors", async () => {
    check(await context.api.get(settings), 401);
    check(await request("post", base, await createUser("owner")).send({ phone }), 403);
    await user.updateOne({ email: "customer@foodhub.com" });
    check(await issue(), 403);
  });

  test("404 JSON for missing challenge", async () => {
    check(await confirm(new mongoose.Types.ObjectId()), 404);
  });

  test("409 JSON for unmatched challenge and unlinked consent", async () => {
    check(await confirm((await challenge()).challengeId), 409);
    check(await request("patch", settings).send({ offers: true }), 409);
  });

  test("410 JSON for expired challenge", async () => {
    const { challengeId } = await challenge();
    await WaChallenge.updateOne({ _id: challengeId }, { expiresAt: new Date(0) });
    check(await confirm(challengeId), 410);
  });

  test("429 JSON after three challenges", async () => {
    for (let i = 0; i < 3; i++) await issue().expect(201);
    check(await issue(), 429);
  });

  for (const [status, send] of [
    [400, () => signed("{")],
    [401, () => context.api.post(webhook).send({})],
    [403, () => context.api.get(webhook)],
    [405, () => context.api.delete(webhook)],
  ]) {
    test("webhook returns safe JSON for " + status, async () => check(await send(), status));
  }

  for (const target of ["settings", "webhook"]) {
    test(target + " logs only the error name and returns safe 500 JSON", async t => {
      const log = t.mock.method(console, "error", () => {});
      const fail = () => { throw new TypeError(phone + " FH-123456 private-document"); };
      let response;
      if (target === "settings") {
        t.mock.method(WaBinding.collection, "findOne", fail);
        response = await request("get", settings);
      } else {
        t.mock.method(mongoose.model("WaInbound").collection, "bulkWrite", fail);
        response = await signed(JSON.stringify({
          entry: [{ changes: [{ value: { messages: [{ id: "wamid.error" }] } }] }],
        }));
      }
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["TypeError"]]);
      check(response, 500);
    });
  }

  test("same user can finish confirmation after a claim without a binding", async () => {
    await WaPhone.create({ _id: phone, user: user._id });
    await confirm((await challenge(true)).challengeId).expect(200);
    assert.equal((await WaBinding.findById(user.id)).phone, phone);
    assert.equal(String((await WaPhone.findById(phone)).user), user.id);
  });

  test("another user's claim stays exclusive and returns safe 409 JSON", async () => {
    const owner = await createUser("customer", "other");
    await WaPhone.create({ _id: phone, user: owner._id });
    const response = await confirm((await challenge(true)).challengeId);
    assert.equal(String((await WaPhone.findById(phone)).user), owner.id);
    assert.equal(await WaBinding.findById(user.id), null);
    check(response, 409);
  });

  for (const persisted of [true, false]) {
    test("failed save " + (persisted ? "keeps a persisted" : "releases an unused") + " claim", async t => {
      const { challengeId } = await challenge(true);
      const save = WaBinding.prototype.save;
      t.mock.method(WaBinding.prototype, "save", async function (...args) {
        if (persisted) await save.apply(this, args);
        throw new Error("simulated lost acknowledgement");
      });
      await confirm(challengeId).expect(500);
      const claim = await WaPhone.findById(phone);
      if (persisted) assert.equal(String(claim?.user), user.id);
      else assert.equal(claim, null);
    });
  }

  test("wa:indexes preserves inbound TTL and expires challenges 24 hours after expiry", async () => {
    await WaChallenge.createCollection();
    // Run the package script target in isolation with dotenv disabled and the harness URI.
    const script = require("../package.json").scripts["wa:indexes"];
    assert.equal(script, "node src/scripts/whatsapp-indexes.js");
    const uri = process.env.MONGO_URI;
    assert.equal(new URL(uri).hostname, "127.0.0.1");
    assert.equal(new URL(uri).port, String(mongoose.connection.port));
    execFileSync(process.execPath, ["-e",
      'require("dotenv").config = () => ({}); require("./src/scripts/whatsapp-indexes.js")'],
      { cwd: require("node:path").resolve(__dirname, ".."), env: { ...process.env, MONGO_URI: uri } });
    for (const [model, seconds] of [[mongoose.model("WaInbound"), 0], [WaChallenge, 86400]]) {
      const indexes = await model.collection.indexes();
      const expiry = indexes.find(index => index.key.expiresAt === 1);
      assert.equal(expiry?.expireAfterSeconds, seconds);
    }
  });
}
