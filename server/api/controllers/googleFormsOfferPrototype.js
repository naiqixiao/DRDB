const asyncHandler = require("express-async-handler");
const moment = require("moment-timezone");
const model = require("../models/DRDB");
const { getRequester } = require("../services/reengagementService");
const { getEffectiveTimezone } = require("../services/timezoneService");
const { createOffer } = require("../services/googleFormsOfferPrototype");

exports.authorize = asyncHandler(async (req, res, next) => {
  const requester = await getRequester(req.userData?.id);
  if (!requester) return res.status(403).json({ message: "An active lab member is required." });

  const scheduleId = Number(req.params.id);
  if (!Number.isSafeInteger(scheduleId) || scheduleId <= 0) {
    return res.status(400).json({ message: "A valid schedule ID is required." });
  }
  const schedule = await model.schedule.findByPk(scheduleId, {
    include: [{
      model: model.appointment,
      attributes: ["id"],
      include: [{ model: model.study, attributes: ["FK_Lab"], required: true }],
    }],
  });
  if (!schedule?.Appointments?.length || schedule.Appointments.some(
    (appointment) => Number(appointment.Study.FK_Lab) !== Number(requester.FK_Lab)
  )) return res.status(404).json({ message: "Schedule not found in your lab." });

  if (schedule.Status !== "TBD" || Number(schedule.Completed) === 1) {
    return res.status(409).json({ message: "Only an open TBD schedule can have a time offer." });
  }
  req.body.lab = requester.FK_Lab;
  next();
});

exports.create = asyncHandler(async (req, res) => {
  const { slots, lab } = req.body;
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > 3 || new Set(slots).size !== slots.length ||
      slots.some((slot) => typeof slot !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(slot))) {
    return res.status(400).json({ message: "Provide one to three distinct appointment times." });
  }

  const zone = await getEffectiveTimezone(lab);
  const format = "YYYY-MM-DDTHH:mm";
  const times = slots.map((slot) => moment.tz(slot, format, true, zone));
  if (times.some((time, i) => !time.isValid() || time.format(format) !== slots[i] || !time.isAfter())) {
    return res.status(400).json({ message: "Choose valid future times in the lab time zone." });
  }

  try {
    const offer = await createOffer(req.oAuth2Client, times.sort((a, b) => a.valueOf() - b.valueOf())
      .map((time) => `${time.format("dddd, MMMM D, YYYY [at] h:mm A")} (${zone})`));
    return res.status(201).json(offer);
  } catch (error) {
    if (error.response?.status === 401 || error.response?.status === 403 || error.response?.data?.error === "invalid_grant") {
      return res.status(424).json({
        message: "Google denied Forms access. Enable the Google Forms API and reconnect the lab Google account in Settings.",
      });
    }
    return res.status(502).json({
      message: "Could not prepare the Google Form. Check that the lab account allows signed-out respondents and try again.",
    });
  }
});
