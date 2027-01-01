const { test } = require("node:test");
const assert = require("node:assert/strict");
const User = require("../src/models/user.model");
const { setup } = require("./helpers/setup");
const { register, cookie, assertCleared, clock } = require("./helpers/auth");

const context = setup();

function post(action, pair) {
  const request = context.api.post(`/api/auth/${action}`);
  return pair ? request.set("Cookie", pair) : request;
}

function session(id) {
  return User.findById(id).select("+refreshToken +refreshTokenIssuedAt");
}

async function rejected(pair) {
  const response = await post("refresh", pair).expect(401);
  assertCleared(response);
  return response.body;
}

test("B62 refresh across JWT seconds rotates both tokens and the stored session", async (t) => {
  const time = clock(t);
  const { compareRefreshToken, verifyAccessToken } = require("../src/utils/token");
  const initial = await register(context.api).expect(201);
  const id = initial.body.user.id;
  time.tick(1000);
  const next = await post("refresh", cookie(initial)).expect(200);
  assert.notEqual(next.body.accessToken, initial.body.accessToken);
  assert.equal(verifyAccessToken(next.body.accessToken).id, id);
  assert.notEqual(cookie(next), cookie(initial));
  const saved = await session(id);
  assert.equal(saved.refreshTokenIssuedAt.getTime(), Date.now());
  assert.ok(await compareRefreshToken(cookie(next).split("=")[1], saved.refreshToken));
  assert.equal(await compareRefreshToken(cookie(initial).split("=")[1], saved.refreshToken), false);
  time.tick(1000);
  await post("refresh", cookie(next)).expect(200);
});

test("B63 missing, invalid, revoked and expired cookies return 401 and clear the cookie", async (t) => {
  const time = clock(t);
  await rejected();
  await rejected("refreshToken=invalid");
  const revoked = await register(context.api).expect(201);
  await post("logout", cookie(revoked)).expect(200);
  await rejected(cookie(revoked));
  const active = await register(context.api, { email: "active@example.test" }).expect(201);
  time.tick(7 * 24 * 60 * 60_000);
  const body = await rejected(cookie(active));
  assert.equal(body.message, "Invalid or expired refresh token");
});

for (const gap of [29, 30, 31]) {
  test(`B64 replay with a ${gap}s issue-time gap rejects the old cookie and ${gap > 30 ? "revokes" : "preserves"} the session`, async (t) => {
    const time = clock(t);
    const initial = await register(context.api).expect(201);
    time.tick(gap * 1000);
    const current = await post("refresh", cookie(initial)).expect(200);
    assert.notEqual(cookie(current), cookie(initial));
    // The grace period compares issue times, independent of the replay time.
    time.tick(60_000);
    await rejected(cookie(initial));
    if (gap > 30) {
      assert.equal((await session(initial.body.user.id)).refreshToken, null);
      await rejected(cookie(current));
    } else {
      await post("refresh", cookie(current)).expect(200);
    }
  });
}

test("B65 logout clears the cookie and revokes the stored session", async () => {
  const initial = await register(context.api).expect(201);
  const response = await post("logout", cookie(initial)).expect(200);
  assertCleared(response);
  const saved = await session(initial.body.user.id);
  assert.equal(saved.refreshToken, null);
  assert.equal(saved.refreshTokenIssuedAt, null);
  await rejected(cookie(initial));
});

test("B66 logout accepts missing and invalid cookies", async () => {
  for (const pair of [undefined, "refreshToken=invalid"]) {
    assertCleared(await post("logout", pair).expect(200));
  }
});
