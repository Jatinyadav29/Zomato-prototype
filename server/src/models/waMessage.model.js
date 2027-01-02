const mongoose = require("mongoose");

const statuses = ["sent", "delivered", "read", "failed"];
const historyEntry = new mongoose.Schema({
  status: { type: String, enum: statuses, required: true },
  at: { type: Date, default: () => new Date() },
}, { _id: false });

const messageSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, required: true },
  providerId: { type: String, required: true },
  template: { type: String, required: true },
  status: { type: String, enum: statuses, required: true },
  history: [historyEntry],
}, { autoIndex: false, versionKey: false });

// Match the previous status in the same write as the history append so
// concurrent or replayed receipts cannot move the message backwards.
const predecessors = new Map([
  ["failed", ["sent"]],
  ["delivered", ["sent", "failed"]],
  ["read", ["sent", "failed", "delivered"]],
]);

messageSchema.statics.applyStatus = async function (providerId, status) {
  const allowed = predecessors.get(status);
  if (!allowed) return;
  await this.updateOne({ providerId, status: { $in: allowed } }, {
    $set: { status },
    $push: { history: { status } },
  });
};

module.exports = mongoose.model("WaMessage", messageSchema);
