const { problem, unexpected } = require("../services/whatsapp-errors");
const express = require("express");
const env = require("../config/env");
const { authUser, authorize } = require("../middlewares/auth.middleware");
const controller = require("../controllers/whatsapp.controller");

const router = express.Router();
const challenges = "/whatsapp/link-challenges";
const customer = [authUser, authorize("customer")];

function configured(req, res, next) {
  if (!env.WA_APP_SECRET) return problem(res, 503, "WhatsApp linking is currently unavailable.");
  next();
}

router.post(challenges, configured, customer, controller.eligible, controller.create);

router.post(challenges + "/:id/confirm", configured, customer, controller.eligible, controller.confirm);
router.route("/users/me/whatsapp")
  .get(customer, controller.get)
  .patch(customer, controller.patch)
  .delete(customer, controller.unlink);

router.use(["/whatsapp", "/users/me/whatsapp"], (req, res) =>
  problem(res, 404, "WhatsApp route not found."));

// Driver errors can include the number or the document being written.
router.use((err, req, res, next) => {
  if (err.code === 11000) return problem(res, 409, "This number is already linked.");
  if (err.name === "VersionError") {
    return problem(res, 409, "WhatsApp settings changed. Refresh and try again.");
  }
  return unexpected(res, err);
});

module.exports = router;
