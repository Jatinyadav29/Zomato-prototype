const { test } = require("node:test");
const { setup } = require("./helpers/setup");
const { createUser } = require("./helpers/fixtures");

// setup loads the frozen env once per test process.
process.env.WA_DEMO_EMAILS = "first@example.test,second@example.test";
process.env.WA_APP_SECRET = "fictional-config-secret";
process.env.WA_VERIFY_TOKEN = "fictional-link-verification-token";
process.env.WA_SEND_ENABLED = "false";
const context = setup();

test("T07 WA_DEMO_EMAILS blocks both configured addresses and allows a regular customer", async () => {
  const { generateAccessToken } = require("../src/utils/token");
  for (const name of ["first", "second", "regular"]) {
    const user = await createUser("customer", name);
    await context.api.post("/api/whatsapp/link-challenges")
      .auth(generateAccessToken(user), { type: "bearer" })
      .send({ phone: "+12025550123" })
      .expect(name === "regular" ? 201 : 403);
  }
});
