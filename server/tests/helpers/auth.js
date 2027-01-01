const assert = require("node:assert/strict");

const credentials = { email: "sam@example.test", password: "test-only-password" };
const account = { ...credentials, name: "Sam", city: "Mumbai" };

function register(api, overrides = {}) {
  return api.post("/api/auth/register").send({ ...account, ...overrides });
}

function cookieHeader(response) {
  const header = response.headers["set-cookie"]?.find(value => value.startsWith("refreshToken="));
  assert.ok(header, "expected refreshToken cookie");
  return header;
}

function cookie(response) {
  const pair = cookieHeader(response).split(";")[0];
  assert.match(pair, /^refreshToken=.+$/);
  return pair;
}

function assertCleared(response) {
  const header = cookieHeader(response);
  assert.match(header, /^refreshToken=; /);
  assert.match(header, /; Path=\/api\/auth(;|$)/);
  assert.match(header, /; Expires=Thu, 01 Jan 1970 00:00:00 GMT/);
}

function clock(t) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2027, 0, 1) });
  return t.mock.timers;
}

module.exports = { credentials, account, register, cookieHeader, cookie, assertCleared, clock };
