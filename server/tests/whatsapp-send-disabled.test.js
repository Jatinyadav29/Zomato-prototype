const { test } = require("node:test");
const assert = require("node:assert/strict");
const { notifications, linkedCheckout, place, fake, cycle, event } = require("./helpers/notifications");

const { context, fetch } = notifications({ enabled: false });

test("WA_SEND_ENABLED=false suppresses a due event without calling either adapter", async () => {
  const id = await place(await linkedCheckout(context.api));
  const adapter = fake();
  await cycle(adapter);
  assert.equal((await event(id)).state, "suppressed");
  await cycle(adapter);
  assert.equal(adapter.send.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});
