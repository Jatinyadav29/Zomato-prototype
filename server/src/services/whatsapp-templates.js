const payments = { cod: "Cash on delivery", upi: "UPI", card: "Card" };
const singleLine = text => text.replace(/\s+/g, " ").trim();

function orderTemplate(order, type, restaurant, phone) {
  const id = String(order._id);
  const body = ["FH-" + id.slice(-8).toUpperCase(), singleLine(restaurant.name)];
  if (type === "placed") {
    const { items, totalAmount, paymentMethod } = order;
    const lines = items.slice(0, 3).map(item => item.quantity + " x " + singleLine(item.name));
    const more = items.length > 3 ? " +" + (items.length - 3) + " more" : "";
    // The approved template already includes the currency symbol.
    body.push(lines.join(", ") + more, String(totalAmount), payments[paymentMethod]);
  }
  return { to: phone, template: "foodhub_order_" + type, language: "en", body, button: id };
}

module.exports = { orderTemplate };
