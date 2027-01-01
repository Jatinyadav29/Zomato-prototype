const Order = require("../../src/models/order.model");
const { createUser, createRestaurant, createMenuItem } = require("./fixtures");

async function orderFixture() {
  const owner = await createUser("owner");
  const customer = await createUser("customer");
  const restaurant = await createRestaurant(owner);
  const item = await createMenuItem(restaurant);

  function createOrder(overrides = {}) {
    return Order.create({
      customer: customer._id,
      restaurant: restaurant._id,
      items: [{ menuItem: item._id, name: item.name, price: item.price, quantity: 1 }],
      totalAmount: item.price,
      ...overrides,
    });
  }

  return { owner, customer, restaurant, createOrder };
}

module.exports = { orderFixture };
