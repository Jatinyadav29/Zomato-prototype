const env = require("../config/env");

function failure(kind) {
  return Object.assign(new Error("WhatsApp template send failed"), { kind });
}

function textParameter(text) {
  return { type: "text", text };
}

async function send({ to, template, language, body, button }) {
  const { WA_GRAPH_VERSION: version, WA_PHONE_NUMBER_ID: phoneId, WA_ACCESS_TOKEN: token } = env;
  if (!/^v\d+\.\d+$/.test(version) || !/^\d+$/.test(phoneId) || !token) {
    throw failure("permanent");
  }
  const payload = {
    messaging_product: "whatsapp",
    to: to.slice(1),
    type: "template",
    template: {
      name: template,
      language: { code: language },
      components: [
        { type: "body", parameters: body.map(textParameter) },
        { type: "button", sub_type: "url", index: "0", parameters: [textParameter(button)] },
      ],
    },
  };

  let response;
  try {
    response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
  } catch {
    // A connection failure or timeout can happen after Meta accepted the send.
    throw failure("unknown");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const { status } = response;
    const code = data?.error?.code;
    console.error(Number.isSafeInteger(code) ? { status, code } : { status });
    if (status === 429) throw failure("transient");
    throw failure(status >= 500 || status === 408 ? "unknown" : "permanent");
  }
  const providerId = data?.messages?.[0]?.id;
  if (typeof providerId !== "string" || !providerId) throw failure("unknown");
  return { providerId };
}

module.exports = { send };
