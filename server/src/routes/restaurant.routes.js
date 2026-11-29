const express = require("express");
const {
  getRestaurants,
  getRestaurantById,
  createRestaurant,
  updateRestaurant,
  deleteRestaurant,
  getTopPerformers,
  getMyRestaurants,
} = require("../controllers/restaurant.controller");
const {
  getMenu,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
} = require("../controllers/menu.controller");
const { getRestaurantOrders } = require("../controllers/order.controller");
const { getRestaurantReviews } = require("../controllers/review.controller");
const { authUser, authorize } = require("../middlewares/auth.middleware");
<<<<<<< HEAD
const { ownerOfRestaurant } = require("../middlewares/ownership.middleware");
=======
const cache = require("../middlewares/cache.middleware");

// Cache times in seconds
const FIVE_MIN = 300;
const TEN_MIN = 600;
const FIFTEEN_MIN = 900;
>>>>>>> 5bf2bbc (Cache public listings and analytics read routes)

const router = express.Router();

// Every owner route on /:id/... goes through ownerOfRestaurant, which checks the
// logged-in owner owns :id and sets req.restaurant. Never use authorize("owner") alone there.

// Restaurants
<<<<<<< HEAD
router.get("/", getRestaurants);
// [frontend fix] static paths must be registered BEFORE "/:id", otherwise
// Express treats "mine" / "top-performers" as an id.
router.get("/mine", authUser, authorize("owner"), getMyRestaurants);
router.get("/top-performers", getTopPerformers);
router.get("/:id", getRestaurantById);
=======
router.get("/", cache(FIVE_MIN), getRestaurants);
router.get("/:id", cache(TEN_MIN), getRestaurantById);
>>>>>>> 5bf2bbc (Cache public listings and analytics read routes)
router.post("/", authUser, authorize("owner"), createRestaurant);
router.patch("/:id", ownerOfRestaurant, updateRestaurant);
router.delete("/:id", ownerOfRestaurant, deleteRestaurant);

// Menu of a restaurant
<<<<<<< HEAD
router.get("/:id/menu", getMenu);
router.post("/:id/menu", ownerOfRestaurant, createMenuItem);
router.patch("/:id/menu/:itemId", ownerOfRestaurant, updateMenuItem);
router.delete("/:id/menu/:itemId", ownerOfRestaurant, deleteMenuItem);
=======
router.get("/:id/menu", cache(TEN_MIN), getMenu);
router.post("/:id/menu", authUser, authorize("owner"), createMenuItem);
router.patch("/:id/menu/:itemId", authUser, authorize("owner"), updateMenuItem);
router.delete(
  "/:id/menu/:itemId",
  authUser,
  authorize("owner"),
  deleteMenuItem,
);
>>>>>>> 5bf2bbc (Cache public listings and analytics read routes)

// Orders of a restaurant (owner dashboard)
router.get("/:id/orders", ownerOfRestaurant, getRestaurantOrders);

// Reviews of a restaurant
router.get("/:id/reviews", cache(FIVE_MIN), getRestaurantReviews);

<<<<<<< HEAD
// Owner analytics (revenue, top customers, ...) live under /api/analytics/restaurants/:id/*
=======
// Revenue of a resturant (owner dashboard)
router.get(
  "/:id/revenue",
  authUser,
  authorize("owner"),
  cache(TEN_MIN, { perUser: true }),
  getResturantRevenue,
);

// Top Customers of a restaurant (owner dashboard)
router.get(
  "/:id/top-customers",
  authUser,
  authorize("owner"),
  cache(TEN_MIN, { perUser: true }),
  getTopCustomers,
);

// TOP Performing Restaurants
router.get("/top-performers", cache(FIFTEEN_MIN), getTopPerformerReasturants);
>>>>>>> 5bf2bbc (Cache public listings and analytics read routes)

module.exports = router;
