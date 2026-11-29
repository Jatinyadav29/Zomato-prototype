const express = require("express");
const {
  getRevenue,
  getTopDishes,
  getPeakHours,
  getStatusBreakdown,
  getTopCustomers,
  getRatings,
  getCityRevenue,
  getMonthlyTrend,
  searchRestaurants,
  getNearbyRestaurants,
} = require("../controllers/analytics.controller");
<<<<<<< HEAD
const { authUser } = require("../middlewares/auth.middleware");
const { ownerOfRestaurant } = require("../middlewares/ownership.middleware");
=======
const { authUser, authorize } = require("../middlewares/auth.middleware");
const cache = require("../middlewares/cache.middleware");
>>>>>>> 5bf2bbc (Cache public listings and analytics read routes)

// This router is mounted at /api (see app.js), so paths below are full paths.
const router = express.Router();

<<<<<<< HEAD
// Restaurant analytics (owner dashboard)
router.get("/analytics/restaurants/:id/revenue", ownerOfRestaurant, getRevenue);
router.get("/analytics/restaurants/:id/top-dishes", ownerOfRestaurant, getTopDishes);
router.get("/analytics/restaurants/:id/peak-hours", ownerOfRestaurant, getPeakHours);
router.get("/analytics/restaurants/:id/status-breakdown", ownerOfRestaurant, getStatusBreakdown);
router.get("/analytics/restaurants/:id/top-customers", ownerOfRestaurant, getTopCustomers);
router.get("/analytics/restaurants/:id/ratings", ownerOfRestaurant, getRatings);
=======
const ownerOnly = [authUser, authorize("owner")];

// Cache times in seconds. Stubs return 501 and 501s are never cached,
// so these only start caching once a task is implemented.
// Owner analytics are cached per user (the user id is part of the key).
const ownerCache = cache(600, { perUser: true });
const platformCache = cache(900);
const publicCache = cache(300);

// Restaurant analytics (owner dashboard)
router.get("/analytics/restaurants/:id/revenue", ownerOnly, ownerCache, getRevenue);
router.get("/analytics/restaurants/:id/top-dishes", ownerOnly, ownerCache, getTopDishes);
router.get("/analytics/restaurants/:id/peak-hours", ownerOnly, ownerCache, getPeakHours);
router.get("/analytics/restaurants/:id/status-breakdown", ownerOnly, ownerCache, getStatusBreakdown);
router.get("/analytics/restaurants/:id/top-customers", ownerOnly, ownerCache, getTopCustomers);
router.get("/analytics/restaurants/:id/ratings", ownerOnly, ownerCache, getRatings);
>>>>>>> 5bf2bbc (Cache public listings and analytics read routes)

// Platform analytics (any logged-in user for now; there is no admin role yet)
router.get("/analytics/platform/city-revenue", authUser, platformCache, getCityRevenue);
router.get("/analytics/platform/monthly-trend", authUser, platformCache, getMonthlyTrend);

// Public restaurant discovery
router.get("/restaurants/search", publicCache, searchRestaurants);
router.get("/restaurants/nearby", publicCache, getNearbyRestaurants);

module.exports = router;
