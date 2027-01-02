function problem(res, status, message) {
  return res.status(status).json({ message });
}

function unexpected(res, error) {
  // Never serialize the driver error, its message, stack or document.
  const name = error?.name;
  console.error(typeof name === "string" && /^[A-Za-z_$][A-Za-z_$0-9]{0,79}$/.test(name)
    ? name : "Error");
  return problem(res, 500, "WhatsApp request failed. Please try again.");
}

module.exports = { problem, unexpected };
