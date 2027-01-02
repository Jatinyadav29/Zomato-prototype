const mongoose = require("mongoose");

const inboundSchema = new mongoose.Schema({
  _id: String,
  providerId: { type: String, required: true },
  status: String,
  expiresAt: { type: Date, required: true },
}, { autoIndex: false, versionKey: false });

module.exports = mongoose.model("WaInbound", inboundSchema);
