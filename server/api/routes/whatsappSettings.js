const router = require("express").Router();
const asyncHandler = require("express-async-handler");
// Loaded lazily so mounting this router does not load the database models.
const settings = () => require("../services/whatsapp/settings");

// req.smsUser and req.smsLab are set and authorized by the parent /api/sms router.
// Every WhatsApp settings route, including reads, is limited to these roles.
const ALLOWED_ROLES = ["Admin", "PI", "Lab manager"];
function requireSettingsRole(req, res, next) {
  if (!ALLOWED_ROLES.includes(req.smsUser?.Role)) {
    return res.status(403).json({ message: "Only an Admin, PI or Lab manager can change WhatsApp settings." });
  }
  next();
}
router.use(requireSettingsRole);

const handle = work => asyncHandler(async (req, res) => {
  try {
    res.json(await work(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message, code: error.code });
  }
});

router.get("/", handle(req => settings().getSettings(req.smsLab)));
router.put("/sender", handle(req => settings().saveSender({
  // The authorized lab comes last, so the request body can never replace it.
  ...(req.body || {}), labId: req.smsLab, actorId: req.smsUser.id,
})));
router.get("/templates", handle(req => settings().getTemplates(req.smsLab)));
router.put("/templates/:type", handle(req => settings().saveTemplate({
  labId: req.smsLab, actorId: req.smsUser.id, type: req.params.type, templateId: req.body?.templateId,
})));
router.delete("/templates/:type", handle(req => settings().deleteTemplate({
  labId: req.smsLab, actorId: req.smsUser.id, type: req.params.type,
})));
router.post("/test", handle(async req => {
  if (req.smsUser?.Role !== "Admin") throw Object.assign(new Error("Only an Admin can send test messages."), { status: 403 });
  return require("../services/sms/send").sendTest({
    labId: req.smsLab, actorId: req.smsUser.id, to: req.body?.to, type: req.body?.type, requestId: req.body?.requestId, channel: "whatsapp",
  });
}));

router.requireSettingsRole = requireSettingsRole;
module.exports = router;
