const express = require("express");
const env = require("../config/env");
const { authUser, authorize } = require("../middlewares/auth.middleware");
const controller = require("../controllers/whatsapp.controller");

const router = express.Router();
const challenges = "/whatsapp/link-challenges";
const customer = [authUser, authorize("customer")];

function configured(req, res, next) {
  if (!env.WA_APP_SECRET) return res.sendStatus(503);
  next();
}

router.post(challenges, configured, customer, controller.create);

module.exports = router;
