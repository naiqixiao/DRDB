// Offer appointment times with Google Forms.
// See docs/google-forms-time-slot-offers-plan.md.
const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const checkAuth = require("../middleware/check-auth");
const { getRequester } = require("../services/reengagementService");
const { getLabOAuth2Client } = require("../utils/emailUtil");
const offers = require("../services/scheduleTimeOfferService");

// Lab membership is the access boundary: offers belong to the requester's lab.
router.use(checkAuth, asyncHandler(async (req, res, next) => {
  const requester = await getRequester(req.userData?.id);
  if (!requester) return res.status(403).json({ message: "An active lab member is required." });
  req.offerUser = requester;
  req.offerLab = Number(requester.FK_Lab);
  next();
}));

function googleAuth(req) {
  try {
    return getLabOAuth2Client(req.offerLab);
  } catch {
    throw Object.assign(new Error("Connect the lab's Google account in Settings first."), { status: 424, code: "RECONNECT_GOOGLE" });
  }
}

const handle = (work) => asyncHandler(async (req, res) => {
  try {
    res.json(await work(req));
  } catch (error) {
    if (!error.status) throw error;
    const { status, message, code, availability } = error;
    res.status(status).json({ message, code, availability });
  }
});

router.post("/check-replies", handle(async (req) => {
  const active = await require("../models/DRDB").scheduleTimeOffer.findOne({
    attributes: ["id"], where: { labId: req.offerLab, status: "active" }, raw: true,
  });
  return { complete: !active || await offers.pollLab(req.offerLab) };
}));

router.get("/badges", handle((req) => offers.badges({ labId: req.offerLab, requesterId: req.offerUser.id })));

router.get("/summaries", handle((req) => offers.summaries({
  labId: req.offerLab, requesterId: req.offerUser.id,
  scheduleIds: String(req.query.ids || "").split(",").filter(Boolean),
})));

// Full schedule rows for the responses panel and the email deep link.
router.get("/schedules", handle(async (req) => {
  const { findScheduleForLab } = require("../services/scheduleService");
  const ids = [...new Set(String(req.query.ids || "").split(",").map(Number))]
    .filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 50);
  const rows = await Promise.all(ids.map((id) => findScheduleForLab(id, req.offerLab)));
  return rows.filter(Boolean);
}));

router.get("/schedule/:scheduleId", handle((req) => offers.getOffer({
  scheduleId: req.params.scheduleId, labId: req.offerLab, requesterId: req.offerUser.id,
})));

// Tentative room-calendar holds still standing for this schedule's offers.
router.get("/schedule/:scheduleId/holds", handle((req) => offers.scheduleHolds({
  scheduleId: req.params.scheduleId, labId: req.offerLab,
})));

// Staff decide after booking: { remove: true } deletes the holds, false keeps them.
router.post("/schedule/:scheduleId/holds", handle((req) => offers.decideHolds({
  scheduleId: req.params.scheduleId, labId: req.offerLab, remove: req.body.remove === true, auth: googleAuth(req),
})));

router.post("/schedule/:scheduleId/availability", handle((req) => offers.checkAvailability({
  scheduleId: req.params.scheduleId, labId: req.offerLab,
  slots: req.body.slots, durationMinutes: req.body.durationMinutes, auth: googleAuth(req),
})));

router.post("/schedule/:scheduleId", handle((req) => offers.createOffer({
  scheduleId: req.params.scheduleId, labId: req.offerLab, requester: req.offerUser,
  slots: req.body.slots, durationMinutes: req.body.durationMinutes,
  requestId: req.body.requestId, previousId: req.body.previousId, previousStatus: req.body.previousStatus,
  replace: req.body.replace === true, acceptRoomWarnings: req.body.acceptRoomWarnings === true,
  auth: googleAuth(req),
})));

router.post("/:offerId/withdraw", handle((req) => offers.withdrawOffer({
  offerId: req.params.offerId, labId: req.offerLab, auth: googleAuth(req),
})));

router.post("/:offerId/seen", handle(async (req) => {
  await offers.markSeen({ offerId: req.params.offerId, labId: req.offerLab, requesterId: req.offerUser.id });
  return { ok: true };
}));

router.post("/:offerId/booking-check", handle((req) => offers.bookingCheck({
  offerId: req.params.offerId, labId: req.offerLab, auth: googleAuth(req),
})));

// Evidence for version 2 holds: how often chosen room times were taken.
router.get("/booking-checks/summary", handle((req) => offers.bookingCheckSummary({
  labId: req.offerLab, days: req.query.days,
})));

module.exports = router;
