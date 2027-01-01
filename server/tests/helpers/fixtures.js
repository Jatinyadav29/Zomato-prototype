const User = require("../../src/models/user.model");
const Restaurant = require("../../src/models/restaurant.model");
const MenuItem = require("../../src/models/menuItem.model");

function createUser(role, name = role) {
  return User.create({ name, role, email: `${name}@example.test`, password: "unused" });
}

function createRestaurant(owner, overrides = {}) {
  return Restaurant.create({
    owner: owner._id,
    name: "Test Kitchen",
    city: "Mumbai",
    area: "Bandra",
    location: { type: "Point", coordinates: [72.83, 19.06] },
    ...overrides,
  });
}

function createMenuItem(restaurant, overrides = {}) {
  return MenuItem.create({
    restaurant: restaurant._id,
    name: "Dosa",
    price: 80,
    ...overrides,
  });
}

async function checkoutFixture(api) {
  const { generateAccessToken } = require("../../src/utils/token");
  const customer = await createUser("customer");
  const owner = await createUser("owner");
  const restaurant = await createRestaurant(owner);
  const item = await createMenuItem(restaurant);
  const token = generateAccessToken(customer);
  const line = { menuItemId: item.id, quantity: 1 };

  function checkout(overrides = {}) {
    return api.post("/api/orders")
      .auth(token, { type: "bearer" })
      .send({ restaurantId: restaurant.id, items: [line], ...overrides });
  }

  return { customer, owner, restaurant, item, line, checkout };
}

module.exports = { createUser, createRestaurant, createMenuItem, checkoutFixture };
