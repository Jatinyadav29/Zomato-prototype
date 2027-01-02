const { test } = require("node:test");
const assert = require("node:assert/strict");
const { notifications, phone, linkedCheckout, place, cycle, event } = require("./helpers/notifications");

const { fetch, context } = notifications();
const message = {
  to: phone, template: "foodhub_order_placed", language: "en",
  body: ["FH-89ABCDEF", "Test Kitchen", "1 x Dosa", "80", "UPI"],
  button: "0123456789abcdef89abcdef",
};

function send() {
  return require("../src/services/whatsapp-cloud").send(message);
}

function accepted() {
  return Response.json({ messaging_product: "whatsapp", messages: [{ id: "wamid.cloud" }] });
}

test("Cloud adapter posts a template with ordered text variables and a dynamic URL suffix", async () => {
  let request;
  fetch.mock.mockImplementationOnce(async (url, options) => {
    request = new Request(url, options);
    return accepted();
  });
  assert.deepEqual(await send(), { providerId: "wamid.cloud" });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(request.url, "https://graph.facebook.com/v23.0/123456789/messages");
  assert.equal(request.method, "POST");
  assert.equal(request.headers.get("authorization"), "Bearer fictional-access");
  assert.match(request.headers.get("content-type"), /^application\/json/i);
  const payload = await request.json();
  assert.equal(payload.messaging_product, "whatsapp");
  assert.equal(payload.type, "template");
  assert.equal(typeof payload.to, "string");
  assert.equal(payload.to.replace(/^\+/, ""), phone.slice(1));
  assert.equal(payload.template.name, message.template);
  assert.deepEqual(payload.template.language, { code: "en" });
  const { components } = payload.template;
  assert.equal(components.length, 2);
  const body = components.find(c => c.type === "body");
  assert.deepEqual(body.parameters, message.body.map(text => ({ type: "text", text })));
  const button = components.find(c => c.type === "button");
  assert.equal(button.sub_type, "url");
  assert.equal(String(button.index), "0");
  assert.deepEqual(button.parameters, [{ type: "text", text: message.button }]);
});

test("WA_MODE=test selects the Cloud adapter only in the dispatch cycle", async () => {
  fetch.mock.mockImplementationOnce(accepted);
  const id = await place(await linkedCheckout(context.api));
  assert.equal(fetch.mock.callCount(), 0);
  await cycle();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal((await event(id)).state, "sent");
});

for (const [reason, response, kind] of [
  ["template rejection", () => Response.json({ error: { message: "Template rejected" } }, { status: 400 }), "permanent"],
  ["rate limit", () => Response.json({ error: { message: "Too many requests" } }, { status: 429 }), "transient"],
  ["missing message ID", () => Response.json({ messages: [] }), "unknown"],
  ["lost response", async () => { throw new TypeError("connection lost"); }, "unknown"],
]) {
  test(`Cloud adapter reports ${reason} as ${kind} without a second send or free text`, async () => {
    fetch.mock.mockImplementationOnce(response);
    await assert.rejects(send(), { kind });
    assert.equal(fetch.mock.callCount(), 1);
  });
}
