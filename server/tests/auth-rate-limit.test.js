const { test } = require("node:test");
const bcrypt = require("bcryptjs");
const User = require("../src/models/user.model");
const { setup } = require("./helpers/setup");
const { account, credentials, clock } = require("./helpers/auth");

// Node runs this file in its own process. Each route has a separate real memory store.
const context = setup();
const minute = 60_000;

test("B71 login allows 10 failures per normalized email and IP in 15 minutes", async (t) => {
  const time = clock(t);
  // Create the user directly so login never consumes registration quota.
  await User.create({ ...account, password: await bcrypt.hash(account.password, 10) });
  const login = (overrides = {}) => context.api.post("/api/auth/login")
    .send({ ...credentials, ...overrides });

  await login().expect(200);
  for (let attempt = 1; attempt <= 10; attempt++) {
    await login({ password: "incorrect" }).expect(401);
  }
  await login({ email: " SAM@EXAMPLE.TEST " }).expect(429, {
    message: "Too many failed login attempts. Try again in 15 minutes.",
  });
  await login({ email: "other@example.test" }).expect(401);
  time.tick(15 * minute - 1);
  await login().expect(429);
  time.tick(1);
  await login().expect(200);
});

test("B71 registration allows 10 requests per IP in one hour", async (t) => {
  const time = clock(t);
  // Invalid bodies reach the real limiter without creating ten accounts.
  const attempt = () => context.api.post("/api/auth/register").send({});
  for (let i = 0; i < 10; i++) await attempt().expect(400);
  await attempt().expect(429, { message: "Too many accounts created from this IP. Try again later." });
  time.tick(60 * minute - 1);
  await attempt().expect(429);
  time.tick(1);
  await attempt().expect(400);
});

test("B71 refresh allows 60 requests per IP in 15 minutes", async (t) => {
  const time = clock(t);
  const attempt = () => context.api.post("/api/auth/refresh");
  for (let i = 0; i < 60; i++) await attempt().expect(401);
  await attempt().expect(429, { message: "Too many requests. Try again later." });
  time.tick(15 * minute - 1);
  await attempt().expect(429);
  time.tick(1);
  await attempt().expect(401);
});
