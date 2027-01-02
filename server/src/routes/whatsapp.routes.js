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

router.post(challenges, configured, customer, controller.eligible, controller.create);

router.post(challenges + "/:id/confirm", configured, customer, controller.eligible, controller.confirm);
router.route("/users/me/whatsapp")
  .get(customer, controller.get)
  .patch(customer, controller.patch)
  .delete(customer, controller.unlink);

// Driver errors can include the number or the document being written.
router.use((err, req, res, next) => {
  if (err.code === 11000 || err.name === "VersionError") return res.sendStatus(409);
  res.sendStatus(500);
});

module.exports = router;
