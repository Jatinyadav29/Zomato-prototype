const { test } = require("node:test");
const assert = require("node:assert/strict");
const { notifications, phone } = require("./helpers/notifications");

const { fetch } = notifications();
const message = {
  to: phone, template: "foodhub_order_preparing", language: "en",
  body: ["FH-89ABCDEF", "Private Kitchen"], button: "0123456789abcdef89abcdef",
};

for (const [name, response, kind, expected] of [
  ["authentication error", () => Response.json({
    error: {
      code: 190, error_subcode: 460, fbtrace_id: "private-trace",
      message: "Rejected fictional-access for " + phone + " at Private Kitchen",
    },
  }, { status: 401 }), "permanent", { status: 401, code: 190 }],
  ["rate limit with a nonnumeric code", () => Response.json({
    error: { code: phone, message: "private rate limit details" },
  }, { status: 429 }), "transient", { status: 429 }],
  ["non-JSON server error", () => new Response("private gateway body", { status: 500 }),
    "unknown", { status: 500 }],
]) {
  test(`Cloud logs only HTTP status and a numeric Meta code for ${name}`, async t => {
    const logs = [];
    for (const method of ["error", "warn", "log", "info", "debug"]) {
      t.mock.method(console, method, (...args) => logs.push(args));
    }
    fetch.mock.mockImplementationOnce(response);
    const { send } = require("../src/services/whatsapp-cloud");
    await assert.rejects(send(message), { kind });
    // Exact arguments exclude credentials, recipient, template data and raw errors.
    assert.deepEqual(logs, [[expected]]);
  });
}
