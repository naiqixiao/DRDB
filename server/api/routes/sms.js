const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const checkAuth = require("../middleware/check-auth");
const model = require("../models/DRDB");
const audit = require("../services/settingsAudit");
const { getRequester } = require("../services/reengagementService");
const policy = require("../services/communication/contactPolicy");
const coverage = require("../services/communication/enrollmentCoverage");
const { defaultContactMethod } = require("../services/communication/contactMethod");
const preferences = require("../services/communication/familyPreferences");
const { maskPhone } = require("../services/sms/phone");
const sms = require("../services/sms/send");
const queue = require("../services/sms/conversations");

// Same boundary as the email reply queue: the requester's own lab, or an Admin.
router.use(checkAuth, asyncHandler(async (req, res, next) => {
  const user = await getRequester(req.userData.id);
  const labId = Number(req.query.lab ?? req.body?.lab ?? user?.FK_Lab);
  if (!user || !Number.isSafeInteger(labId) || labId <= 0 || (Number(user.FK_Lab) !== labId && user.Role !== "Admin")) {
    return res.status(403).json({ message: "An active member of this lab is required." });
  }
  req.smsUser = user;
  req.smsLab = labId;
  next();
}));

router.use("/settings", require("./smsSettings"));

const adminOnly = (req, res, next) => req.smsUser.Role === "Admin" ? next() : res.status(403).json({ message: "Only an Admin can change enrollment coverage." });
const handle = work => asyncHandler(async (req, res) => {
  try {
    res.json(await work(req));
  } catch (error) {
    if (/^SMS_(UNKNOWN|MISSING)_/.test(error.code)) error.status = 400;
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message, code: error.code, ...(error.reasons ? { reasons: error.reasons } : {}) });
  }
});
const familyId = (req) => {
  if (!/^[1-9]\d{0,9}$/.test(req.params.id)) throw Object.assign(new Error("A family ID is required."), { status: 400 });
  return Number(req.params.id);
};

async function familyStatus(id, labId) {
  const facts = await policy.loadSmsFacts({ familyId: id, labId });
  if (!facts.family || policy.contactRestrictions(facts.family).includes("TRAINING_FAMILY")) {
    throw Object.assign(new Error("Family not found."), { status: 404 });
  }
  const now = new Date();
  const purposes = Object.fromEntries(coverage.PURPOSES.map((purpose) => {
    const reasons = policy.smsProblems({ ...facts, purpose, now });
    return [purpose, { eligible: !reasons.length, reasons: reasons.map(code => ({ code, message: policy.REASONS[code] })) }];
  }));
  const history = await model.communicationPreferenceEvent.findAll({ where: { familyId: id }, order: [["id", "DESC"]], limit: 50 });
  const people = await model.personnel.findAll({ where: { id: [...new Set(history.map(row => row.actorId).filter(Boolean))] }, attributes: ["id", "Name"] });
  const names = new Map(people.map(person => [person.id, person.Name]));
  const { phone, source, present } = policy.smsNumber(facts.family);
  const parse = (value) => { try { return JSON.parse(value); } catch { return null; } };
  let whatsapp = null;
  if (await model.whatsappSender.count({ where: { labId } })) {
    const waFacts = await policy.loadSmsFacts({ familyId: id, labId, channel: "whatsapp" });
    const waPurposes = Object.fromEntries(coverage.PURPOSES.map((purpose) => {
      const reasons = policy.smsProblems({ ...waFacts, purpose, now, channel: "whatsapp" });
      return [purpose, { eligible: !reasons.length, reasons: reasons.map(code => ({ code, message: policy.REASONS[code] })) }];
    }));
    whatsapp = { purposes: waPurposes };
  }
  return {
    whatsapp,
    settings: preferences.settingsOf(facts.family),
    defaultContactMethod: await defaultContactMethod(model.systemSetting, labId),
    number: { source, present, masked: phone ? maskPhone(phone) : null },
    purposes,
    // The lab that received STOP is not named to other labs.
    block: facts.block ? { blockedAt: facts.block.blockedAt, source: facts.block.source } : null,
    history: history.map(row => ({
      id: row.id, at: row.createdAt, by: names.get(row.actorId) || null, source: row.source,
      previous: parse(row.previousValue), next: parse(row.newValue), reason: row.reason,
    })),
  };
}

router.get("/families/:id", handle(req => familyStatus(familyId(req), req.smsLab)));

router.patch("/families/:id", handle(async (req) => {
  const { changes, reason } = req.body || {};
  const id = familyId(req);
  await preferences.savePreferences({ familyId: id, changes, reason, actorId: req.smsUser.id, labId: req.smsLab });
  return familyStatus(id, req.smsLab);
}));

// One booking message: preview, then send with the preview's token.
const bookingText = req => ({
  labId: req.smsLab, scheduleId: req.body?.scheduleId, appointmentIds: req.body?.appointmentIds, type: req.body?.type, body: req.body?.body,
});
const channelOf = req => {
  const channel = req.body?.channel ?? "sms";
  if (!["sms", "whatsapp"].includes(channel)) throw Object.assign(new Error("Choose Text or WhatsApp."), { status: 400, code: "INVALID_CHANNEL" });
  return channel;
};
router.post("/preview", handle(async req => sms.preview({ ...bookingText(req), channel: channelOf(req) })));
router.post("/send", handle(async req => sms.send({
  ...bookingText(req), channel: channelOf(req), actorId: req.smsUser.id, token: req.body?.token, requestId: req.body?.requestId,
})));

// Texts and WhatsApp messages from parents. The channel and reply window
// come from the saved conversation in the queue service.
router.get("/conversations", handle(req => queue.list({ labId: req.smsLab, view: req.query.view, page: req.query.page })));
router.get("/members", handle(req => queue.members({ labId: req.smsLab })));
router.get("/conversations/:id", handle(req => queue.read({ labId: req.smsLab, id: req.params.id })));
router.patch("/conversations/:id", handle(req => queue.change({ labId: req.smsLab, id: req.params.id, actorId: req.smsUser.id, changes: req.body?.changes })));
router.post("/conversations/:id/reply", handle(req => sms.reply({
  labId: req.smsLab, actorId: req.smsUser.id, conversationId: req.params.id, body: req.body?.body, requestId: req.body?.requestId, outsideHours: req.body?.outsideHours === true,
})));
// Staff looked up an unclear message in the provider console. This records the answer and sends nothing.
router.post("/messages/:id/settle", handle(async (req) => {
  const result = await queue.settleUncertain({ labId: req.smsLab, messageId: req.params.id, sent: req.body?.sent });
  await audit(req.smsUser.id, `recorded whether text ${Number(req.params.id)} was sent`, [req.body.sent ? "sent" : "not sent"]);
  return result;
}));

router.get("/coverage", adminOnly, handle(async () => ({ rules: await coverage.loadRules(), purposes: coverage.PURPOSES })));

router.put("/coverage", adminOnly, handle(async (req) => {
  const rules = await coverage.saveRules(req.body?.rules);
  await audit(req.smsUser.id, "updated text messaging enrollment coverage", rules.map(rule => rule.id));
  return { rules };
}));

module.exports = router;
