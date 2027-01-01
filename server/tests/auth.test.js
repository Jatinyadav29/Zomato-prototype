const { test } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const User = require("../src/models/user.model");
const { setup } = require("./helpers/setup");
const { account, credentials, register, cookie, clock } = require("./helpers/auth");

const context = setup();

function assertPublic(user, role = "customer") {
  assert.ok(user.id);
  assert.ok(user.createdAt);
  assert.deepEqual(user, {
    id: user.id, name: account.name, email: account.email, role,
    city: account.city, createdAt: user.createdAt,
  });
}

function assertSession(response, role) {
  const { verifyAccessToken, verifyRefreshToken } = require("../src/utils/token");
  const { user, accessToken } = response.body;
  assertPublic(user, role);
  const access = verifyAccessToken(accessToken);
  assert.equal(access.id, user.id);
  assert.equal(access.role, role);
  assert.equal(verifyRefreshToken(cookie(response).split("=")[1]).id, user.id);
  assert.deepEqual(Object.keys(response.body).sort(), ["accessToken", "message", "user"]);
}

for (const role of ["customer", "owner"]) {
  test(`B51 registers the ${role} role with a public profile and session`, async () => {
    const response = await register(context.api, { role }).expect(201);
    assertSession(response, role);
    assert.equal((await User.findById(response.body.user.id)).role, role);
  });
}

test("B52 defaults registration to customer", async () => {
  const { body } = await register(context.api).expect(201);
  assert.equal(body.user.role, "customer");
  assert.equal((await User.findById(body.user.id)).role, "customer");
});

test("B53 normalizes email on registration and login", async () => {
  const { body } = await register(context.api, { email: "  SaM@Example.TEST " }).expect(201);
  assert.equal(body.user.email, account.email);
  assert.equal((await User.findById(body.user.id)).email, account.email);
  const login = await context.api.post("/api/auth/login")
    .send({ ...credentials, email: " SAM@EXAMPLE.test  " }).expect(200);
  assert.equal(login.body.user.id, body.user.id);
});

test("B54 rejects duplicate normalized email", async () => {
  await register(context.api).expect(201);
  await register(context.api, { email: " SAM@example.test " }).expect(409);
  assert.equal(await User.countDocuments(), 1);
});

test("B56 stores a password hash and excludes credentials from JSON", async () => {
  const { body } = await register(context.api).expect(201);
  const saved = await User.findById(body.user.id).select("+password");
  assert.notEqual(saved.password, account.password);
  assert.ok(await bcrypt.compare(account.password, saved.password));
  assert.ok(!JSON.stringify(body).includes(account.password));
  assert.ok(!JSON.stringify(body).includes(saved.password));
  assertPublic(body.user);
});

test("B57 valid login returns a public profile and session", async () => {
  const registered = await register(context.api).expect(201);
  const login = await context.api.post("/api/auth/login").send(credentials).expect(200);
  assertSession(login, "customer");
  assert.equal(login.body.user.id, registered.body.user.id);
});

test("B58 wrong password and unknown email return the same 401", async () => {
  await register(context.api).expect(201);
  for (const overrides of [{ password: "wrong-password" }, { email: "unknown@example.test" }]) {
    await context.api.post("/api/auth/login").send({ ...credentials, ...overrides })
      .expect(401, { message: "Invalid email or password" });
  }
});

test("B59 bearer token returns only the current public user", async () => {
  const { body } = await register(context.api).expect(201);
  assertPublic(body.user);
  await context.api.get("/api/auth/me").auth(body.accessToken, { type: "bearer" })
    .expect(200, { user: body.user });
});

test("B60 distinguishes missing, invalid and expired access tokens", async (t) => {
  const time = clock(t);
  const { generateAccessToken } = require("../src/utils/token");
  const user = await require("./helpers/fixtures").createUser("customer");
  const token = generateAccessToken(user);
  const me = () => context.api.get("/api/auth/me");
  await me().expect(401, { message: "Access token missing" });
  await me().auth("invalid", { type: "bearer" }).expect(401, { message: "Invalid access token" });
  time.tick(15 * 60_000 - 1000);
  await me().auth(token, { type: "bearer" }).expect(200);
  time.tick(1000);
  await me().auth(token, { type: "bearer" }).expect(401, { message: "Access token expired" });
});

test("B61 a valid token for a deleted user returns 404", async () => {
  const { generateAccessToken } = require("../src/utils/token");
  const user = await require("./helpers/fixtures").createUser("customer");
  const token = generateAccessToken(user);
  await user.deleteOne();
  await context.api.get("/api/auth/me").auth(token, { type: "bearer" })
    .expect(404, { message: "User not found" });
});
