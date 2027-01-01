const { test } = require("node:test");
const { setup } = require("./helpers/setup");
const { register, credentials } = require("./helpers/auth");

// Keep these invalid registrations out of the successful registrations' IP quota.
const context = setup();

test("B55 rejects missing credentials, invalid role and passwords outside 6–128 characters", async () => {
  for (const overrides of [
    { name: undefined }, { email: undefined }, { password: undefined },
    { role: "admin" }, { password: "a".repeat(5) }, { password: "a".repeat(129) },
  ]) {
    await register(context.api, overrides).expect(400);
  }
  for (const missing of ["email", "password"]) {
    await context.api.post("/api/auth/login").send({ ...credentials, [missing]: undefined }).expect(400);
  }
});
