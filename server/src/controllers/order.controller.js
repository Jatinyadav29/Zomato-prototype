const Order = require("../models/order.model");
const Restaurant = require("../models/restaurant.model");
const MenuItem = require("../models/menuItem.model");
const getPagination = require("../utils/pagination");
const findOwnedRestaurant = require("../utils/ownership");
const clearCache = require("../utils/clearCache");

const PAYMENT_METHODS = ["upi", "card", "cod"];
const CANCEL_REASONS = Order.schema.path("cancelReason").enumValues;
const MAX_ORDER_LINES = 50;

// Which status an order is allowed to move to next
const NEXT_STATUSES = {
  placed: ["preparing", "cancelled"],
  preparing: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
};

// Orders change the revenue / top customers / analytics of one restaurant.
// Platform-wide rankings (top performers, platform analytics) are left to
// expire on their own TTL, one order barely moves them.
function clearOrderCache(restaurantId) {
  return clearCache([
    `cache:/api/restaurants/${restaurantId}/revenue*`,
    `cache:/api/restaurants/${restaurantId}/top-customers*`,
    `cache:/api/analytics/restaurants/${restaurantId}/*`,
  ]);
}

// POST /api/orders  (customer)
// Body: { restaurantId, paymentMethod, items: [{ menuItemId, quantity }] }
async function createOrder(req, res) {
  const { restaurantId, items, paymentMethod = "cod" } = req.body;

  if (typeof restaurantId !== "string" || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: "restaurantId and at least one item are required" });
  }
  if (items.length > MAX_ORDER_LINES) {
    return res.status(400).json({ message: `An order can have at most ${MAX_ORDER_LINES} different items` });
  }
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return res.status(400).json({ message: "paymentMethod must be upi, card or cod" });
  }
  for (const item of items) {
    if (typeof item.menuItemId !== "string" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      return res.status(400).json({ message: "Each item needs a menuItemId and a quantity from 1 to 20" });
    }
  }

  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant) {
    return res.status(404).json({ message: "Restaurant not found" });
  }
  if (!restaurant.isOpen) {
    return res.status(400).json({ message: "Restaurant is closed right now" });
  }

  // Load all requested menu items in one query, only from this restaurant
  const menuItemIds = items.map((item) => item.menuItemId);
  const menuItems = await MenuItem.find({
    _id: { $in: menuItemIds },
    restaurant: restaurant._id,
    isAvailable: true,
  });

  // Never trust prices from the client: copy name and price from the database
  const orderItems = [];
  let totalAmount = 0;

  for (const item of items) {
    const menuItem = menuItems.find((m) => m._id.toString() === item.menuItemId);
    if (!menuItem) {
      return res.status(400).json({ message: `Menu item ${item.menuItemId} is not available in this restaurant` });
    }

    orderItems.push({
      menuItem: menuItem._id,
      name: menuItem.name,
      price: menuItem.price,
      quantity: item.quantity,
    });
    totalAmount += menuItem.price * item.quantity;
  }

  const order = await Order.create({
    customer: req.user.id,
    restaurant: restaurant._id,
    items: orderItems,
    totalAmount,
    paymentMethod,
    status: "placed",
    events: [{ type: "placed" }],
  });

  await clearOrderCache(restaurant._id);
  res.status(201).json({ order });
}

// GET /api/orders/my?page=1&limit=10  (customer)
async function getMyOrders(req, res) {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { customer: req.user.id };

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("restaurant", "name city area"),
    Order.countDocuments(filter),
  ]);

  res.json({ page, limit, total, totalPages: Math.ceil(total / limit), orders });
}

// GET /api/orders/:id  (customer)
async function getOrder(req, res) {
  const order = await Order.findOne({ _id: req.params.id, customer: req.user.id })
    .populate("restaurant", "name city area")
    .lean();
  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }
  order.allowedActions = order.status === "placed" ? ["cancel"] : [];
  res.json({ order });
}

// PATCH /api/orders/:id/cancel  (customer)
async function cancelOrder(req, res) {
  const reason = req.body?.reason;
  if (!CANCEL_REASONS.includes(reason)) {
    return res.status(400).json({ message: "Invalid cancellation reason" });
  }

  const filter = { _id: req.params.id, customer: req.user.id };
  const updated = await Order.findOneAndUpdate(
    { ...filter, status: "placed" },
    {
      $set: {
        status: "cancelled",
        cancelledBy: "customer",
        cancelReason: reason,
        cancelledAt: new Date(),
      },
      $push: { events: { type: "cancelled" } },
    },
    { returnDocument: "after" },
  );
  if (updated) {
    await clearOrderCache(updated.restaurant);
    return res.json({ order: updated });
  }

  // A concurrent customer cancellation and a later retry share the same result.
  const order = await Order.findOne(filter);
  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }
  if (order.status === "cancelled" && order.cancelledBy === "customer") {
    return res.json({ order });
  }
  res.status(409).json({ message: "Order cannot be cancelled" });
}

// GET /api/restaurants/:id/orders?page=1&limit=10&status=placed  (owner)
async function getRestaurantOrders(req, res) {
  const restaurant = req.restaurant; // set by ownerOfRestaurant

  const { page, limit, skip } = getPagination(req.query);
  const filter = { restaurant: restaurant._id };
  if (req.query.status) {
    filter.status = String(req.query.status);
  }

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("customer", "name"),
    Order.countDocuments(filter),
  ]);

  res.json({ page, limit, total, totalPages: Math.ceil(total / limit), orders });
}

// PATCH /api/orders/:id/status  (owner)
// Body: { status: "preparing" | "delivered" | "cancelled" }
async function updateOrderStatus(req, res) {
  const { status } = req.body;

  const order = await Order.findById(req.params.id);
  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  // The order must belong to a restaurant owned by this owner
  const { error } = await findOwnedRestaurant(order.restaurant, req.user.id);
  if (error) {
    return res.status(error.status).json({ message: error.message });
  }

  const allowed = NEXT_STATUSES[order.status];
  if (!allowed.includes(status)) {
    return res.status(400).json({
      message: `Cannot change status from "${order.status}" to "${status}". Allowed: ${allowed.join(", ") || "none"}`,
    });
  }

  // Compare-and-set: only update if the status is still the one we just checked.
  // Without this, two requests at the same time (e.g. "delivered" and "cancelled")
  // could both pass the check above and the last write would win.
  const changes = { status };
  if (status === "cancelled") {
    changes.cancelledBy = "owner";
    changes.cancelledAt = new Date();
  }
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status },
    { $set: changes, $push: { events: { type: status } } },
    { returnDocument: "after" },
  );
  if (!updated) {
    return res.status(409).json({ message: "Order status was changed by someone else. Refresh and try again." });
  }
  await clearOrderCache(order.restaurant);
  res.json({ order: updated });
}

module.exports = { createOrder, getMyOrders, getOrder, cancelOrder, getRestaurantOrders, updateOrderStatus };
