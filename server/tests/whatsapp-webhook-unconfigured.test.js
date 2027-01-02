const { test } = require("node:test");
const { setup } = require("./helpers/setup");

// Separate process so config is loaded without either credential.
delete process.env.WA_VERIFY_TOKEN;
delete process.env.WA_APP_SECRET;
const context = setup();

for (const method of ["get", "post"]) {
  test(`T04 server starts without WhatsApp credentials and ${method} returns 503`, async () => {
    await context.api.get("/").expect(200);
    await context.api[method]("/api/webhooks/whatsapp").expect(503);
  });
}
