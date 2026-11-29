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
const { authUser } = require("../middlewares/auth.middleware");
const { ownerOfRestaurant } = require("../middlewares/ownership.middleware");
const cache = require("../middlewares/cache.middleware");

// This router is mounted at /api (see app.js), so paths below are full paths.
const router = express.Router();

// Cache times in seconds. Stubs return 501 and 501s are never cached,
// so these only start caching once a task is implemented.
// Owner analytics are cached per user (the user id is part of the key) and the
// cache runs AFTER ownerOfRestaurant, so a cached response is never served to a non-owner.
const ownerCache = cache(600, { perUser: true });
const platformCache = cache(900);
const publicCache = cache(300);

// Restaurant analytics (owner dashboard)
router.get("/analytics/restaurants/:id/revenue", ownerOfRestaurant, ownerCache, getRevenue);
router.get("/analytics/restaurants/:id/top-dishes", ownerOfRestaurant, ownerCache, getTopDishes);
router.get("/analytics/restaurants/:id/peak-hours", ownerOfRestaurant, ownerCache, getPeakHours);
router.get("/analytics/restaurants/:id/status-breakdown", ownerOfRestaurant, ownerCache, getStatusBreakdown);
router.get("/analytics/restaurants/:id/top-customers", ownerOfRestaurant, ownerCache, getTopCustomers);
router.get("/analytics/restaurants/:id/ratings", ownerOfRestaurant, ownerCache, getRatings);

// Platform analytics (any logged-in user for now; there is no admin role yet)
router.get("/analytics/platform/city-revenue", authUser, platformCache, getCityRevenue);
router.get("/analytics/platform/monthly-trend", authUser, platformCache, getMonthlyTrend);

// Public restaurant discovery
router.get("/restaurants/search", publicCache, searchRestaurants);
router.get("/restaurants/nearby", publicCache, getNearbyRestaurants);

module.exports = router;
