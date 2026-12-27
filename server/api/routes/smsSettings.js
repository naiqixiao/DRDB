const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const settings = require("../services/sms/settings");

// req.smsUser and req.smsLab are set and authorized by the parent /api/sms router.
// Every settings route, including reads, is limited to these roles.
const ALLOWED_ROLES = ["Admin", "PI", "Lab manager"];
function requireSettingsRole(req, res, next) {
  if (!ALLOWED_ROLES.includes(req.smsUser?.Role)) {
    return res.status(403).json({ message: "Only an Admin, PI or Lab manager can change text message settings." });
  }
  next();
}
router.use(requireSettingsRole);
router.use("/whatsapp", require("./whatsappSettings"));

const handle = work => asyncHandler(async (req, res) => {
  try {
    res.json(await work(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message, code: error.code });
  }
});

router.get("/", handle(req => settings.getSettings(req.smsLab)));
router.put("/sender", handle(req => settings.saveSender({
  // The authorized lab comes last, so the request body can never replace it.
  ...(req.body || {}), labId: req.smsLab, actorId: req.smsUser.id,
})));
router.put("/templates/:type", handle(req => settings.saveTemplate({
  labId: req.smsLab, actorId: req.smsUser.id, type: req.params.type, body: req.body?.body, version: req.body?.version,
})));
router.delete("/templates/:type", handle(req => settings.deleteTemplate({
  labId: req.smsLab, actorId: req.smsUser.id, type: req.params.type,
})));
router.post("/test", (req, res, next) => {
  if (req.smsUser.Role !== "Admin") return res.status(403).json({ message: "Only an Admin can send a test text." });
  next();
}, handle(req => settings.sendTestText({
  labId: req.smsLab, actorId: req.smsUser.id, to: req.body?.to, type: req.body?.type, requestId: req.body?.requestId,
})));

router.requireSettingsRole = requireSettingsRole;
module.exports = router;
