const Restaurant = require("../models/restaurant.model");
const MenuItem = require("../models/menuItem.model");
<<<<<<< HEAD
=======
const findOwnedRestaurant = require("../utils/ownership");
const clearCache = require("../utils/clearCache");

// Clears every cached menu page (all filters) of one restaurant
function clearMenuCache(restaurantId) {
  return clearCache(`cache:/api/restaurants/${restaurantId}/menu*`);
}
>>>>>>> 2acd05f (Clear related cache keys after orders, reviews, menu and restaurant writes)

// GET /api/restaurants/:id/menu?category=Starters&isVeg=true
async function getMenu(req, res) {
  const restaurant = await Restaurant.findById(req.params.id);
  if (!restaurant) {
    return res.status(404).json({ message: "Restaurant not found" });
  }

  const filter = { restaurant: restaurant._id };
  if (req.query.category) {
    filter.category = String(req.query.category);
  }
  if (req.query.isVeg !== undefined) {
    filter.isVeg = req.query.isVeg === "true";
  }

  const menuItems = await MenuItem.find(filter).sort({ category: 1, name: 1 });

  res.json({
    restaurant: { id: restaurant._id, name: restaurant.name },
    count: menuItems.length,
    menuItems,
  });
}

// POST /api/restaurants/:id/menu  (owner)
// Body: { name, category, price, isVeg, isAvailable }
async function createMenuItem(req, res) {
  const restaurant = req.restaurant; // set by ownerOfRestaurant

  const { name, category, price, isVeg, isAvailable } = req.body;
  const menuItem = await MenuItem.create({
    restaurant: restaurant._id,
    name,
    category,
    price,
    isVeg,
    isAvailable,
  });

  await clearMenuCache(restaurant._id);
  res.status(201).json({ menuItem });
}

// PATCH /api/restaurants/:id/menu/:itemId  (owner)
async function updateMenuItem(req, res) {
  const restaurant = req.restaurant; // set by ownerOfRestaurant

  const menuItem = await MenuItem.findOne({
    _id: req.params.itemId,
    restaurant: restaurant._id,
  });
  if (!menuItem) {
    return res.status(404).json({ message: "Menu item not found" });
  }

  const allowedFields = ["name", "category", "price", "isVeg", "isAvailable"];
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      menuItem[field] = req.body[field];
    }
  }

  await menuItem.save();
  await clearMenuCache(restaurant._id);
  res.json({ menuItem });
}

// DELETE /api/restaurants/:id/menu/:itemId  (owner)
async function deleteMenuItem(req, res) {
  const restaurant = req.restaurant; // set by ownerOfRestaurant

  const menuItem = await MenuItem.findOneAndDelete({
    _id: req.params.itemId,
    restaurant: restaurant._id,
  });
  if (!menuItem) {
    return res.status(404).json({ message: "Menu item not found" });
  }

  await clearMenuCache(restaurant._id);
  res.json({ message: "Menu item deleted" });
}

module.exports = {
  getMenu,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
};
