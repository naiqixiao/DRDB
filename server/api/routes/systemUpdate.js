const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const controller = require("../controllers/systemUpdate");

router.get("/version", controller.getVersion);
router.get("/", checkAuth, controller.getStatus);
router.post("/check", checkAuth, controller.checkForUpdates);
router.post("/start", checkAuth, controller.startUpdate);

module.exports = router;
