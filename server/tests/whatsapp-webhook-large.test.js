const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const mongoose = require("mongoose");
const { setup } = require("./helpers/setup");

const secret = "fictional-large-batch-secret";
process.env.WA_APP_SECRET = secret;
process.env.WA_VERIFY_TOKEN = "fictional-large-batch-token";
process.env.WA_SEND_ENABLED = "false";
const context = setup();

test("T05 signed webhook batch over 100 KB returns 200 and saves every message", async () => {
  const messages = Array.from({ length: 32 }, (_, i) => ({
    id: `wamid.large-${i}`,
    from: "12025550123",
    timestamp: "1798800000",
    type: "text",
    text: { body: "x".repeat(3500) },
  }));
  const value = {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "12025550124", phone_number_id: "900001" },
    contacts: [{ profile: { name: "Test" }, wa_id: "12025550123" }],
    messages,
  };
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "800001", changes: [{ field: "messages", value }] }],
  });
  assert.ok(Buffer.byteLength(raw) > 100 * 1024);
  const signature = createHmac("sha256", secret).update(raw).digest("hex");

  await context.api.post("/api/webhooks/whatsapp")
    .type("json")
    .set("X-Hub-Signature-256", "sha256=" + signature)
    .send(raw)
    .expect(200);

  const saved = await mongoose.model("WaInbound").find().lean();
  assert.deepEqual(saved.map(row => row.providerId).sort(), messages.map(m => m.id).sort());
});
