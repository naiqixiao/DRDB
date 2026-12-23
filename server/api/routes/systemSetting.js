const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const SystemSettingController = require("../controllers/systemSetting");
const GoogleCredentialsController = require("../controllers/googleCredentials");

router.get("/email-branding/:labId", checkAuth, SystemSettingController.getEmailBranding);
router.post("/email-branding/:labId/preview", checkAuth, SystemSettingController.previewEmailBranding);

router.get("/public-branding", SystemSettingController.getPublicBranding);
router.get("/branding-assets/:fileName", SystemSettingController.getBrandingAsset);
router.post("/branding-asset", checkAuth, SystemSettingController.uploadBrandingAsset);

// Only accessible by authorized users (Admin checks should be performed in controller or via role-based middleware)
router.put("/operations", checkAuth, SystemSettingController.saveOperationsSettings);
router.get("/operations", checkAuth, SystemSettingController.getOperationsSettings);
router.get("/", checkAuth, SystemSettingController.getSettings);
router.post("/", checkAuth, SystemSettingController.updateSetting);

router.get("/google-credentials", checkAuth, ...GoogleCredentialsController.guard, GoogleCredentialsController.status);
router.post("/google-credentials/check", checkAuth, ...GoogleCredentialsController.guard, GoogleCredentialsController.check);
router.post("/google-credentials", checkAuth, ...GoogleCredentialsController.guard, GoogleCredentialsController.install);

module.exports = router;
