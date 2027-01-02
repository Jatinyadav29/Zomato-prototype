const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const mongoose = require("mongoose");
const { setup } = require("./helpers/setup");

const token = "fictional-verification-token";
const secret = "fictional-app-secret";
process.env.WA_VERIFY_TOKEN = token;
process.env.WA_APP_SECRET = secret;
process.env.WA_SEND_ENABLED = "false";
const context = setup({ production: true });
const route = "/api/webhooks/whatsapp";
const query = {
  "hub.mode": "subscribe",
  "hub.verify_token": token,
  "hub.challenge": "0012345",
};

// Capture Morgan and console output without printing the test credentials.
let logs;
beforeEach(t => {
  logs = "";
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    t.mock.method(stream, "write", (chunk, ...args) => {
      // Node's test runner uses binary frames on stdout.
      if (typeof chunk !== "string") return write(chunk, ...args);
      logs += chunk.toString();
      return true;
    });
  }
});

test("T04 valid subscription echoes the exact challenge as text", async () => {
  await context.api.get(route).query(query)
    .expect(200, query["hub.challenge"]).expect("Content-Type", /^text\/plain\b/);
});

for (const [name, overrides] of [
  ["wrong mode", { "hub.mode": "unsubscribe" }],
  ["wrong token", { "hub.verify_token": "fake-mismatch" }],
  ["missing token", { "hub.verify_token": undefined }],
]) {
  test(`T04 rejects ${name}`, async () => {
    await context.api.get(route).query({ ...query, ...overrides }).expect(403);
  });
}

test("T04 request logs omit verification tokens", async () => {
  await context.api.get(route).query(query);
  await context.api.get(route).query({ ...query, "hub.verify_token": "fake-mismatch" });
  assert.ok(!logs.includes(token) && !logs.includes("fake-mismatch"), "verification token logged");
});

// Meta WhatsApp Cloud API, Webhook Payload Reference
// https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api
const phone = "12025550123";
const metadata = { display_phone_number: "12025550124", phone_number_id: "900001" };
const messages = ["a", "b"].map(key => ({
  from: phone, id: "wamid.in-" + key, timestamp: "1798800000",
  type: "text", text: { body: "private-fictional-text-" + key },
}));
const statuses = [
  { id: "wamid.out-a", status: "sent" },
  { id: "wamid.out-b", status: "sent" },
  { id: "wamid.out-a", status: "delivered" },
].map((event, i) => ({ ...event, timestamp: String(1798800001 + i), recipient_id: phone }));

function change(events) {
  return { field: "messages", value: { messaging_product: "whatsapp", metadata, ...events } };
}

const batch = {
  object: "whatsapp_business_account",
  entry: [
    { id: "800001", changes: [
      change({ contacts: [{ profile: { name: "Test" }, wa_id: phone }], messages }),
      change({ statuses: statuses.slice(0, 2) }),
    ] },
    { id: "800001", changes: [change({ statuses: statuses.slice(2) })] },
  ],
};
const raw = JSON.stringify(batch, null, 2) + "\n";

function sign(body) {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

function post(body, signature) {
  const request = context.api.post(route).type("json");
  if (signature) request.set("X-Hub-Signature-256", signature);
  return request.send(body);
}

async function allRecords() {
  const collections = await mongoose.connection.db.collections();
  return (await Promise.all(collections.map(c => c.find().toArray()))).flat();
}

for (const [name, signature] of [
  ["missing signature", null],
  ["wrong signature", sign("fictional unrelated bytes")],
  ["signature over reserialized JSON", sign(JSON.stringify(batch))],
]) {
  test(`T04 ${name} returns 401 without writing`, async () => {
    const response = await post(raw, signature);
    assert.deepEqual(await allRecords(), []);
    assert.equal(response.status, 401);
  });
}

test("T04 POST logs omit signatures, phone numbers and bodies", async () => {
  for (const signature of [sign(raw), sign("wrong")]) {
    await post(raw, signature);
    for (const value of [signature.slice(7), phone, metadata.display_phone_number,
      ...messages.map(m => m.text.body)]) {
      assert.ok(!logs.includes(value), "sensitive POST data logged");
    }
  }
});

// SRS specifies WaInbound but leaves the stored field names open.
function checkEvents(records) {
  assert.equal(records.length, messages.length + statuses.length);
  const rows = records.map(record => JSON.stringify(record));
  for (const event of [...messages, ...statuses]) {
    const matches = rows.filter(row => row.includes(event.id) &&
      (!event.status || row.includes(JSON.stringify(event.status))));
    assert.equal(matches.length, 1, event.id + " " + (event.status || "message"));
  }
}

test("T05 raw signed batch saves every event before acknowledgement", async () => {
  await post(raw, sign(raw)).expect(200);
  checkEvents(await mongoose.model("WaInbound").find().lean());
});

test("T05 replay and changed delivery metadata do not duplicate events", async () => {
  const retry = structuredClone(batch);
  retry.entry[0].changes[0].value.messages[0].text.body = "changed-fictional-text";
  retry.entry[0].changes[1].value.statuses[0].timestamp = "1798800099";
  for (const body of [raw, raw, JSON.stringify(retry)]) {
    await post(body, sign(body)).expect(200);
    checkEvents(await mongoose.model("WaInbound").find().lean());
  }
});

test("T05 no message text is stored and every event expires in 30 days", async () => {
  const month = 30 * 86400000;
  const earliest = Date.now() + month - 1000;
  await post(raw, sign(raw)).expect(200);
  const latest = Date.now() + month + 1000;
  const stored = JSON.stringify(await allRecords());
  for (const message of messages) assert.ok(!stored.includes(message.text.body));
  const records = await mongoose.model("WaInbound").find().lean();
  checkEvents(records);
  for (const record of records) {
    assert.ok(Object.values(record).some(value =>
      value instanceof Date && value >= earliest && value <= latest), "missing 30-day expiry");
  }
});

test("T05 database write failure returns 500", async t => {
  // Fail at the MongoDB driver boundary, independent of the Mongoose save API.
  const collection = mongoose.mongo.Collection.prototype;
  let attempted = false;
  for (const method of ["insertOne", "insertMany", "bulkWrite", "updateOne",
    "updateMany", "findOneAndUpdate", "replaceOne"]) {
    t.mock.method(collection, method, async () => {
      attempted = true;
      throw new Error("simulated inbound write failure");
    });
  }
  await post(raw, sign(raw)).expect(500);
  assert.ok(attempted, "expected a MongoDB write");
});
