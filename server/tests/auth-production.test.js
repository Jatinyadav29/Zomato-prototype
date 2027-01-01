const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./helpers/setup");
const { register, cookieHeader, cookie, clock } = require("./helpers/auth");

const context = setup({ production: true });

test("B67 production sets Secure, HttpOnly, Strict and the auth path on refresh cookies", async (t) => {
  const time = clock(t);
  const initial = await register(context.api).expect(201);
  time.tick(1000);
  const rotated = await context.api.post("/api/auth/refresh")
    .set("Cookie", cookie(initial)).expect(200);
  const logout = await context.api.post("/api/auth/logout")
    .set("Cookie", cookie(rotated)).expect(200);
  for (const response of [initial, rotated, logout]) {
    const flags = cookieHeader(response).split("; ").slice(1);
    for (const flag of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/api/auth"]) {
      assert.ok(flags.includes(flag), flag);
    }
  }
});
