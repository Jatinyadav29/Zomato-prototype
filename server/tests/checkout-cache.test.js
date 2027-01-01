const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./helpers/setup");
const { checkoutFixture } = require("./helpers/fixtures");

const redis = { status: "ready", scan() {}, del() {} };
const context = setup({ redis });

test("B16 checkout succeeds when Redis invalidation fails", async (t) => {
  const { checkout } = await checkoutFixture(context.api);
  const scan = t.mock.method(redis, "scan", async () => {
    throw new Error("simulated Redis failure");
  });
  await checkout().expect(201);
  assert.ok(scan.mock.callCount() > 0);
});

test("B17 invalidates restaurant revenue, top customers and analytics", async (t) => {
  const { restaurant, checkout } = await checkoutFixture(context.api);
  const patterns = [
    `cache:/api/restaurants/${restaurant.id}/revenue*`,
    `cache:/api/restaurants/${restaurant.id}/top-customers*`,
    `cache:/api/analytics/restaurants/${restaurant.id}/*`,
  ];
  const scanned = [];
  const deleted = [];
  t.mock.method(redis, "scan", async (_cursor, match, pattern) => {
    assert.equal(match, "MATCH");
    scanned.push(pattern);
    return ["0", [pattern.replace("*", "example")]];
  });
  t.mock.method(redis, "del", async (...keys) => deleted.push(...keys));

  await checkout().expect(201);
  assert.deepEqual(scanned.sort(), patterns.sort());
  assert.deepEqual(deleted.sort(), patterns.map(pattern => pattern.replace("*", "example")).sort());
});
