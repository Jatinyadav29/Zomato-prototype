const mongoose = require("mongoose");
const { Schema } = mongoose;

const decision = new Schema({
  type: { type: String, enum: ["orderUpdates", "offers"], required: true },
  granted: { type: Boolean, required: true },
  source: { type: String, enum: ["website", "whatsapp", "unlink"], required: true },
  textVersion: { type: String, required: true },
  at: { type: Date, required: true },
}, { _id: false });

// One document per user, retained after unlink for consent history.
const binding = new Schema({
  user: { type: Schema.Types.ObjectId, required: true },
  phone: String,
  verifiedAt: Date,
  orderUpdates: { type: Boolean, default: false },
  offers: { type: Boolean, default: false },
  consentHistory: [decision],
}, { autoIndex: false, optimisticConcurrency: true });

// MongoDB's built-in _id constraint is the exclusive claim on a number.
const phone = new Schema({
  _id: String,
  user: { type: Schema.Types.ObjectId, required: true },
}, { autoIndex: false, versionKey: false });

module.exports = {
  WaBinding: mongoose.model("WaBinding", binding),
  WaPhone: mongoose.model("WaPhone", phone),
};
