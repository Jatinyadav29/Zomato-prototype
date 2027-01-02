const { test } = require("node:test");
const assert = require("node:assert/strict");
const { notifications, linkedCheckout, place, cycle, event } = require("./helpers/notifications");

const { fetch, context } = notifications({ mode: null });

test("unset WA_MODE defaults to mock even with sending enabled and credentials configured", async () => {
  const id = await place(await linkedCheckout(context.api));
  assert.equal(require("../src/config/env").WA_MODE, "mock");
  await cycle();
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await event(id)).state, "sent");
});
