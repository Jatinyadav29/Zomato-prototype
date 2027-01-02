const { createHash, timingSafeEqual } = require("node:crypto");
const env = require("../config/env");

// Compare fixed-size digests even when the submitted token has a different length.
function digest(value) {
  return createHash("sha256").update(value).digest();
}

function verify(req, res) {
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
  if (mode !== "subscribe" || typeof token !== "string" || typeof challenge !== "string" ||
      !timingSafeEqual(digest(token), digest(env.WA_VERIFY_TOKEN))) {
    return res.sendStatus(403);
  }
  res.type("text/plain").send(challenge);
}

module.exports = { verify };
