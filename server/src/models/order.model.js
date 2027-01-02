const mongoose = require("mongoose");

// Name and price are copied from the menu item when the order is placed,
// so old orders stay correct even if the menu changes later.
const orderItemSchema = new mongoose.Schema(
  {
    menuItem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MenuItem",
      required: true,
    },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const statuses = ["placed", "preparing", "delivered", "cancelled"];
const eventSchema = new mongoose.Schema({
  type: { type: String, enum: statuses, required: true },
  state: {
    type: String,
    enum: ["pending", "sending", "sent", "suppressed", "failed", "uncertain"],
    default: "pending",
  },
  attempts: { type: Number, default: 0 },
  createdAt: { type: Date, default: () => new Date() },
  nextAttemptAt: { type: Date, default: () => new Date() },
  leaseUntil: Date,
});

const orderSchema = new mongoose.Schema(
  {
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    restaurant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Restaurant",
      required: true,
      index: true,
    },
    items: {
      type: [orderItemSchema],
      validate: {
        validator: (items) => items.length > 0,
        message: "An order needs at least one item",
      },
    },
    totalAmount: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: statuses,
      default: "placed",
    },
    events: { type: [eventSchema], default: undefined, select: false },
    cancelledBy: { type: String, enum: ["customer", "owner"] },
    cancelReason: {
      type: String,
      enum: ["changed_mind", "ordered_by_mistake", "taking_too_long", "other"],
    },
    cancelledAt: Date,
    paymentMethod: {
      type: String,
      enum: ["upi", "card", "cod"],
      default: "cod",
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    // create() returns the inserted document without applying query projections.
    toJSON: { transform(doc, result) { delete result.events; } },
  },
);

const orderModel = mongoose.model("Order", orderSchema);

// orderModel.createIndexes({ createdAt: 1 });

module.exports = orderModel;
