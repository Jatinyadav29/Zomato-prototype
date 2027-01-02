const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { setup } = require("./helpers/setup");
const { createUser, checkoutFixture } = require("./helpers/fixtures");

const secret = "fictional-link-test-secret";
delete process.env.WA_DEMO_EMAILS;
process.env.WA_APP_SECRET = secret;
process.env.WA_VERIFY_TOKEN = "fictional-link-verification-token";
process.env.WA_SEND_ENABLED = "false";
const context = setup();
const challenges = "/api/whatsapp/link-challenges";
const settings = "/api/users/me/whatsapp";
const phone = "+12025550123";
const other = "+12025550125";
const minute = 60000;
let customer;

beforeEach(async t => {
  customer = await createUser("customer", "linker");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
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

test("T06 anonymous challenge creation requires authentication", async () => {
  await context.api.post(challenges).send({ phone }).expect(401);
});

test("T06 owners cannot create challenges", async () => {
  await issue(await createUser("owner")).expect(403);
});

test("T06 rejects non-E.164 input", async () => {
  for (const invalid of ["", "202-555-0123", "+0123456789", "+1234567890123456"]) {
    await issue(customer, invalid).expect(400);
  }
});

test("T06 only the initiating account can confirm after a sender match", async () => {
  const challenge = await start();
  await confirm(customer, challenge).expect(409);
  await inbound(challenge.code, other).expect(200);
  await confirm(customer, challenge).expect(409);
  await inbound(challenge.code).expect(200);
  await confirm(await createUser("customer", "another"), challenge).expect(404);
  await confirm(customer, challenge).expect(200);
});

test("T06 replaying a consumed code cannot confirm twice", async () => {
  const challenge = await link();
  await inbound(challenge.code).expect(200);
  await confirm(customer, challenge).expect(409);
});

test("T06 even a matched challenge expires at ten minutes", async t => {
  const challenge = await matched();
  assert.equal(new Date(challenge.expiresAt).getTime(), Date.now() + 10 * minute);
  t.mock.timers.tick(10 * minute);
  await confirm(customer, challenge).expect(410);
});

test("T06 a code arriving after expiry cannot revive a challenge", async t => {
  const challenge = await start();
  t.mock.timers.tick(10 * minute + 1);
  await inbound(challenge.code).expect(200);
  await confirm(customer, challenge).expect(410);
});

for (const kind of ["wrong sender", "wrong code"]) {
  for (const count of [4, 5]) {
    test(`T06 ${count} ${kind} attempts ${count === 5 ? "kill" : "preserve"} the challenge`, async () => {
      const challenge = await start();
      const code = String(challenge.code);
      const wrong = code.slice(0, -1) + (code.endsWith("1") ? "2" : "1");
      for (let i = 0; i < count; i++) {
        const event = kind === "wrong sender" ? inbound(code, other) : inbound(wrong);
        await event.expect(200);
      }
      await confirm(customer, challenge).expect(409);
      await inbound(code).expect(200);
      const response = await confirm(customer, challenge);
      if (count === 4) assert.equal(response.status, 200);
      else assert.ok([409, 410].includes(response.status), "exhausted challenge must fail");
    });
  }
}

for (const limit of ["account", "number"]) {
  test(`T06 three codes per ${limit} in a rolling 15-minute window`, async t => {
    const users = [customer];
    for (let i = 1; i < 4; i++) users.push(await createUser("customer", "user" + i));
    function attempt(i) {
      return limit === "account" ? issue(customer, "+1202555013" + i) : issue(users[i]);
    }
    await attempt(0).expect(201);
    t.mock.timers.tick(minute);
    await attempt(1).expect(201);
    await attempt(2).expect(201);
    t.mock.timers.tick(14 * minute - 1);
    await attempt(3).expect(429);
    t.mock.timers.tick(2);
    await attempt(3).expect(201);
  });
}

for (const email of ["customer@foodhub.com", "owner@foodhub.com"]) {
  test(`T07 blocks demo email ${email} even with customer role`, async () => {
    await customer.updateOne({ email });
    await issue(customer).expect(403);
  });
}

test("T07 confirmation rejects a number already linked to someone else", async () => {
  await link();
  const rival = await createUser("customer", "rival");
  await confirm(rival, await matched(rival)).expect(409);
});

test("T07 concurrent confirmations have exactly one winner with autoIndex off", async () => {
  const rival = await createUser("customer", "rival");
  const first = await matched();
  const second = await matched(rival);
  const results = await Promise.all([confirm(customer, first), confirm(rival, second)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const winner = results[0].status === 200 ? customer : rival;
  const loser = winner === customer ? rival : customer;
  const claim = await mongoose.model("WaPhone").collection.findOne({ _id: phone });
  assert.equal(String(claim.user), winner.id);
  await checkConsent(winner, false, false);
  await unlinked(loser);
});

test("T06 inbound messages without a phone cannot match or exhaust a code", async () => {
  const challenge = await start();
  for (let i = 0; i < 5; i++) await inbound(challenge.code, null).expect(200);
  await confirm(customer, challenge).expect(409);
  await inbound(challenge.code).expect(200);
  await confirm(customer, challenge).expect(200);
});

test("T06 replay of a recorded event cannot match a new challenge", async () => {
  const id = "wamid.already-recorded";
  await inbound("unrelated private message", phone, id).expect(200);
  const challenge = await start();
  await inbound(challenge.code, phone, id).expect(200);
  await confirm(customer, challenge).expect(409);
  await inbound(challenge.code).expect(200);
  await confirm(customer, challenge).expect(200);
});

test("T06 matching failure returns 500 and the same event can be retried", async t => {
  const challenge = await start();
  const id = "wamid.retry-link";
  const name = mongoose.model("WaChallenge").collection.name;
  // Allow the inbound receipt to succeed. Fail only the processing write.
  const proto = mongoose.mongo.Collection.prototype;
  let failed = false;
  for (const method of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne",
    "findOneAndReplace", "bulkWrite"]) {
    const original = proto[method];
    t.mock.method(proto, method, async function (...args) {
      if (this.collectionName === name) {
        failed = true;
        throw new Error("simulated challenge write failure");
      }
      return original.apply(this, args);
    });
  }
  await inbound(challenge.code, phone, id).expect(500);
  assert.ok(failed);
  t.mock.restoreAll();
  await inbound(challenge.code, phone, id).expect(200);
  await confirm(customer, challenge).expect(200);
  assert.equal(await mongoose.model("WaInbound").countDocuments({ providerId: id }), 1);
});

async function assertPrivate(...texts) {
  for (const collection of await mongoose.connection.db.collections()) {
    for (const row of await collection.find().toArray()) {
      for (const text of texts) {
        assert.ok(!JSON.stringify(row).includes(text),
          "plaintext stored in " + collection.collectionName);
      }
    }
  }
}

test("T06 MongoDB never stores plaintext challenges or inbound message bodies", async () => {
  const challenge = await start();
  const privateText = "fictional private text " + randomUUID();
  await assertPrivate(challenge.code);
  await inbound(privateText).expect(200);
  await inbound(challenge.code).expect(200);
  await assertPrivate(challenge.code, privateText);
  await confirm(customer, challenge).expect(200);
  await assertPrivate(challenge.code, privateText);
});

for (const method of ["get", "patch", "delete"]) {
  test(`T08 ${method.toUpperCase()} WhatsApp settings requires authentication`, async () => {
    await context.api[method](settings).expect(401);
  });
}

const emptySettings = {
  whatsapp: { linked: false, phoneLast4: null, verifiedAt: null, orderUpdates: false, offers: false },
};

function unlinked(user) {
  return request(user, "get", settings).expect(200, emptySettings);
}

async function checkLinked(response, user, orderUpdates, offers, number) {
  const binding = await mongoose.model("WaBinding").findOne({ user: user._id, phone: number }).lean();
  assert.ok(binding?.verifiedAt instanceof Date);
  assert.equal(binding.orderUpdates, orderUpdates);
  assert.equal(binding.offers, offers);
  assert.deepEqual(response.body, { whatsapp: {
    linked: true, phoneLast4: number.slice(-4), verifiedAt: binding.verifiedAt.toISOString(),
    orderUpdates, offers,
  } });
}

async function change(user, orderUpdates, offers, number = phone) {
  const result = await request(user, "patch", settings).send({ orderUpdates, offers }).expect(200);
  await checkLinked(result, user, orderUpdates, offers, number);
}

function unlink(user) {
  return request(user, "delete", settings).expect(200, emptySettings);
}

async function checkConsent(user, orderUpdates, offers, number = phone) {
  const result = await request(user, "get", settings).expect(200);
  await checkLinked(result, user, orderUpdates, offers, number);
}

test("T08 unlinked settings are empty and DELETE is idempotent", async () => {
  await unlinked(customer);
  await unlink(customer);
  await unlink(customer);
  await unlinked(customer);
});

test("T08 unlinked customers cannot opt in", async () => {
  await request(customer, "patch", settings).send({ orderUpdates: true, offers: true }).expect(409);
});

test("T08 empty and non-boolean changes are rejected without mutation", async () => {
  await link();
  for (const body of [{}, { orderUpdates: "true", offers: false }, { orderUpdates: true, offers: 1 }]) {
    await request(customer, "patch", settings).send(body).expect(400);
    await checkConsent(customer, false, false);
  }
});

test("T08 both consents start off and can be set independently", async () => {
  await link();
  await checkConsent(customer, false, false);
  await change(customer, true, false);
  await checkConsent(customer, true, false);
  await change(customer, false, true);
  await checkConsent(customer, false, true);
});

for (const [command, keepUpdates] of [["sToP", false], ["UNsubscribe", false], ["Stop OffERS", true]]) {
  test(`T08 ${command} disables ${keepUpdates ? "only offers" : "both consents"} with sending off`, async () => {
    await link();
    await change(customer, true, true);
    await checkConsent(customer, true, true);
    await inbound(command).expect(200);
    await checkConsent(customer, keepUpdates, false);
  });
}

test("T08 replaying STOP after fresh consent has no effect", async () => {
  await link();
  await change(customer, true, true);
  const id = "wamid.stop-once";
  await inbound("STOP", phone, id).expect(200);
  await checkConsent(customer, false, false);
  await change(customer, true, true);
  await inbound("STOP", phone, id).expect(200);
  await checkConsent(customer, true, true);
});

test("T08 changing a number releases it and the old sender loses control", async () => {
  await link();
  await link(customer, other);
  await change(customer, true, true, other);
  await inbound("STOP", phone).expect(200);
  await checkConsent(customer, true, true, other);
  await inbound("STOP", other).expect(200);
  await checkConsent(customer, false, false, other);
  await link(await createUser("customer", "next"));
});

test("T08 unlink releases the number without transferring consent", async () => {
  await link();
  await change(customer, true, true);
  await unlink(customer);
  await unlinked(customer);
  assert.equal(await mongoose.model("WaPhone").findById(phone), null);
  const next = await createUser("customer", "next");
  await link(next);
  await checkConsent(next, false, false);
});

test("T06 stores HMAC-SHA256 and records match and consumption separately", async t => {
  const challenge = await start();
  const Challenge = mongoose.model("WaChallenge");
  const read = () => Challenge.collection.findOne({ phone, user: customer._id });
  const row = await read();
  assert.equal(String(row._id), challenge.challengeId);
  const digest = createHmac("sha256", secret).update(challenge.code).digest();
  const actual = row.codeDigest;
  if (typeof actual === "string") {
    assert.ok(["hex", "base64", "base64url"].some(format => digest.toString(format) === actual));
  } else {
    assert.deepEqual(Buffer.from(actual.value()), digest);
  }
  assert.equal(row.expiresAt.getTime(), Date.now() + 10 * minute);
  assert.equal(row.attempts, 0);
  assert.ok(!row.matchedAt && !row.usedAt);
  t.mock.timers.tick(1000);
  await inbound(challenge.code).expect(200);
  assert.equal((await read()).matchedAt.getTime(), Date.now());
  assert.ok(!(await read()).usedAt);
  await unlinked(customer);
  t.mock.timers.tick(1000);
  await confirm(customer, challenge).expect(200);
  assert.equal((await read()).usedAt.getTime(), Date.now());
});

test("T06 only a standalone code matches, ignoring surrounding whitespace and case", async () => {
  const { code, challengeId } = await start();
  await inbound("please link " + code).expect(200);
  await confirm(customer, { challengeId }).expect(409);
  await inbound("  " + code.toLowerCase() + "\n").expect(200);
  await confirm(customer, { challengeId }).expect(200);
});

test("T06 duplicate wrong-sender events spend only one MongoDB attempt", async () => {
  const challenge = await start();
  for (let i = 0; i < 5; i++) await inbound(challenge.code, other, "wamid.same").expect(200);
  const row = await mongoose.model("WaChallenge").findById(challenge.challengeId);
  assert.equal(row.attempts, 1);
  await inbound(challenge.code).expect(200);
  await confirm(customer, challenge).expect(200);
});

test("T08 unlink preserves dated, versioned website, WhatsApp and unlink decisions", async t => {
  await link();
  const website = Date.now();
  await change(customer, true, true);
  t.mock.timers.tick(1000);
  const stop = Date.now();
  await inbound("STOP OFFERS").expect(200);
  t.mock.timers.tick(1000);
  const revoked = Date.now();
  await unlink(customer);
  await unlink(customer);
  const binding = await mongoose.model("WaBinding").findOne({ user: customer._id }).lean();
  assert.equal(binding.consentHistory.length, 4);
  for (const [type, granted, source, time] of [
    ["orderUpdates", true, "website", website],
    ["offers", true, "website", website],
    ["offers", false, "whatsapp", stop],
    ["orderUpdates", false, "unlink", revoked],
  ]) {
    assert.ok(binding.consentHistory.some(entry =>
      entry.type === type && entry.granted === granted && entry.source === source &&
      entry.textVersion === "v1" && entry.at.getTime() === time),
    "missing " + source + " history for " + type);
  }
});

test("T08 checkout and STOP make no outbound requests even after opt-in", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected outbound request");
  });
  const fixture = await checkoutFixture(context.api);
  await link(fixture.customer);
  await fixture.checkout().expect(201);
  await change(fixture.customer, true, true);
  await fixture.checkout().expect(201);
  await inbound("STOP").expect(200);
  await checkConsent(fixture.customer, false, false);
  await unlink(fixture.customer);
  assert.equal(fetch.mock.callCount(), 0);
  if (mongoose.models.WaMessage) assert.equal(await mongoose.models.WaMessage.countDocuments(), 0);
});

test("T06 simultaneous requests cannot exceed the per-number limit", async () => {
  const users = await Promise.all(["one", "two", "three", "four"].map(name => createUser("customer", name)));
  const responses = await Promise.all(users.map(user => issue(user)));
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 201, 201, 429]);
});
