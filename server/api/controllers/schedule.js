const { familyScope, joinedFamilyScope } = require("../utils/trainingScope");
const { OPEN_STATUSES } = require("../utils/deferredFollowUp");
const { Op, literal } = require("sequelize");
const moment = require("moment");
const log = require("../controllers/log");
const { getRequester, appointmentTransaction } = require("../services/reengagementService");
const scheduleService = require("../services/scheduleService");
const { releaseFamilyLock } = require("../utils/familyLock");
const momentTz = require("moment-timezone");
const { getEffectiveTimezone, getGeneralTimezone } = require("../services/timezoneService");
const operationsSettings = require("../services/operationsSettings");
const model = require("../models/DRDB");

async function getLabSettings(labId) {
  const numericLabId = Number(labId);
  if (!Number.isInteger(numericLabId) || numericLabId <= 0) return {};

  const row = await model.systemSetting.findOne({
    where: { SettingKey: `LabSettings_${numericLabId}` },
  });

  if (!row?.SettingValue) return {};

  try {
    return JSON.parse(row.SettingValue);
  } catch (error) {
    return {};
  }
}

async function canUpdateCompletedConfirmedSchedules(labId) {
  const settings = await getLabSettings(labId);
  return settings.allowUpdateCompleted === true;
}

// Closure fields are set only by the server (scheduleService, autoCompletion).
// Deferral fields are set only by POST /api/schedule/defer.
function withoutClosureFields(body) {
  const { ClosedBy, ClosedAt, StatusBeforeClosure, BookedDurationMinutes, BookingGeneration, ...changes } = body;
  return scheduleService.applyDeferralFields(changes);
}

function isCompletedConfirmed(schedule) {
  return (
    schedule &&
    schedule.Status === "Confirmed" &&
    (schedule.Completed === true || schedule.Completed === 1)
  );
}

function parsePagination(query) {
  const requestedLimit = Number.parseInt(query.limit, 10);
  const requestedOffset = Number.parseInt(query.offset, 10);

  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0
    ? Math.min(requestedLimit, 200)
    : 100;
  const offset = Number.isInteger(requestedOffset) && requestedOffset >= 0
    ? requestedOffset
    : 0;

  return { limit, offset };
}

// Temporary wrapper to log exact errors!
const asyncHandler = fn => (req, res, next) => {
  return Promise.resolve(fn(req, res, next)).catch(err => {
    console.error("----- ASYNC HANDLER CAUGHT AN ERROR -----");
    console.error(err);
    next(err);
  });
};

// ─── CREATE ─────────────────────────────────────────────────────────────
exports.create = asyncHandler(async (req, res) => {
  const labId = req.body.lab || req.userData?.lab;
  const timeZone = await getEffectiveTimezone(labId);
  const schedule = await scheduleService.createSchedule(
    req.body,
    req.oAuth2Client,
    labId,
    timeZone,
    req.userData?.id
  );
  await log.createLog("Appointment Created", req.body.User, `added a study appointment to a schedule (${schedule.id})`);
  res.status(200).json(schedule);
});

// ─── UPDATE ─────────────────────────────────────────────────────────────
exports.update = asyncHandler(async (req, res) => {
  const existing = await model.schedule.findOne({
    where: { id: req.body.id },
    attributes: ["id", "Status", "Completed"],
  });

  if (isCompletedConfirmed(existing)) {
    const labId = req.body.lab || req.userData?.lab;
    const allowed = await canUpdateCompletedConfirmedSchedules(labId);
    if (!allowed) {
      return res.status(403).json({
        message: "Editing completed confirmed schedules is disabled by lab settings.",
      });
    }
  }

  const labId = req.body.lab || req.userData?.lab;
  const timeZone = await getEffectiveTimezone(labId);
  const schedule = await scheduleService.updateSchedule(
    req.body,
    req.oAuth2Client,
    labId,
    timeZone,
    req.userData?.id
  );
  
  await log.createLog("Appointment Updated", req.body.User, `updated a study appointment (${schedule.id})`);
  res.status(200).send(schedule);
});

// ─── Deferred follow-ups ─────────────────────────────────────────────────
const DEFERRAL_MAX_DAYS = 365;
const DEFERRAL_MAX_NOTE_LENGTH = 2000;

exports.defer = asyncHandler(async (req, res) => {
  const scheduleId = Number(req.body?.id);
  if (!Number.isInteger(scheduleId) || scheduleId <= 0) {
    return res.status(400).json({ message: "A valid schedule id is required." });
  }

  const requester = await getRequester(req.userData?.id);
  if (!requester) return res.status(403).json({ message: "An active lab member is required." });

  const attempted = req.body.Attempted === true;
  const rawUntil = req.body.DeferredUntil;
  if (attempted && rawUntil !== null) {
    return res.status(400).json({ message: "Marking an attempt requires clearing the follow-up date." });
  }
  const clearing = rawUntil === null || rawUntil === "";

  let DeferredUntil = null;
  if (!clearing) {
    if (typeof rawUntil !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawUntil.trim())) {
      return res.status(400).json({ message: "DeferredUntil must be a YYYY-MM-DD date, or empty to clear." });
    }
    const day = moment(rawUntil.trim(), "YYYY-MM-DD", true);
    if (!day.isValid()) {
      return res.status(400).json({ message: "DeferredUntil is not a real date." });
    }
    const today = momentTz.tz(await getEffectiveTimezone(requester.FK_Lab)).format("YYYY-MM-DD");
    if (day.format("YYYY-MM-DD") < today) {
      return res.status(400).json({ message: "DeferredUntil cannot be in the past." });
    }
    if (day.format("YYYY-MM-DD") > moment.utc(today).add(DEFERRAL_MAX_DAYS, "days").format("YYYY-MM-DD")) {
      return res.status(400).json({ message: `DeferredUntil must be within ${DEFERRAL_MAX_DAYS} days.` });
    }
    DeferredUntil = day.format("YYYY-MM-DD");
  }

  const rawNote = req.body.DeferredNote;
  const DeferredNote =
    DeferredUntil === null
      ? null
      : typeof rawNote === "string" && rawNote.trim()
        ? rawNote.trim().slice(0, DEFERRAL_MAX_NOTE_LENGTH)
        : null;

  const result = await appointmentTransaction(async (transaction) => {
    const existing = await model.schedule.findByPk(scheduleId, { lock: true, transaction });
    if (!existing) return 404;

    const appointments = await model.appointment.findAll({
      where: { FK_Schedule: scheduleId },
      attributes: ["id"],
      include: [{ model: model.study, attributes: ["FK_Lab"], required: true }],
      transaction,
    });
    if (!appointments.length || appointments.some(
      (appointment) => Number(appointment.Study.FK_Lab) !== Number(requester.FK_Lab)
    )) return 404;
    if (Number(existing.Completed) === 1 || !OPEN_STATUSES.includes(existing.Status)) return 409;

    const expectedDate = req.body.ExpectedDeferredUntil;
    const expectedNote = req.body.ExpectedDeferredNote;
    if ((attempted && !existing.DeferredUntil) ||
        (expectedDate !== undefined && existing.DeferredUntil !== expectedDate) ||
        (expectedNote !== undefined && existing.DeferredNote !== expectedNote)) return 409;

    if (DeferredUntil) {
      const family = await model.family.findByPk(existing.FK_Family, { lock: true, transaction });
      if (!family || (family.AssignedLab != null && Number(family.AssignedLab) !== Number(requester.FK_Lab))) return 409;
      await family.update({ AssignedLab: requester.FK_Lab }, { transaction });
    }

    const changes = { DeferredUntil, DeferredNote };
    if (attempted) {
      changes.FollowUpAttemptedAt = new Date();
      changes.FollowUpAttemptedBy = requester.id;
    }
    if (existing.DeferredUntil !== DeferredUntil) changes.AvailabilityPromptedAt = null;
    await existing.update(changes, { transaction });
    return 200;
  });
  if (result === 404) return res.status(404).json({ message: "Schedule not found in your lab." });
  if (result === 409) {
    return res.status(409).json({ message: "The schedule or family assignment has changed. Reload it and try again." });
  }

  try {
    const lab = await model.lab.findByPk(requester.FK_Lab, { attributes: ["LabName"] });
    const labName = (lab?.LabName || "").replace(/[\\/]/g, "_");
    await log.createLog(
      attempted ? "Deferred follow-up attempted" : "Schedule Deferral",
      { Name: requester.Name, Email: requester.Email, LabName: labName },
      attempted ? `marked follow-up attempted for schedule (${scheduleId}).`
        : DeferredUntil ? `deferred follow-up for schedule (${scheduleId}) until ${DeferredUntil}.`
          : `removed the follow-up deferral from schedule (${scheduleId}).`
    );
  } catch (error) {
    console.error("Could not write the deferred follow-up activity log:", error.message);
  }

  res.status(200).send({ id: scheduleId, DeferredUntil, DeferredNote });
});

exports.deferredFollowUps = asyncHandler(async (req, res) => {
  const requester = await getRequester(req.userData?.id);
  if (!requester) return res.status(403).json({ message: "An active lab member is required." });

  const studyId = Number(req.query.study);
  const labId = Number(requester.FK_Lab);
  if (!Number.isSafeInteger(studyId) || studyId <= 0) {
    return res.status(400).json({ message: "A valid study id is required." });
  }
  const study = await model.study.findOne({ where: { id: studyId, FK_Lab: labId }, attributes: ["id"] });
  if (!study) return res.status(404).json({ message: "Study not found in your lab." });

  const { limit, offset } = parsePagination(req.query);
  const today = momentTz.tz(await getEffectiveTimezone(labId)).format("YYYY-MM-DD");
  const where = {
    Status: { [Op.in]: OPEN_STATUSES },
    Completed: false,
    DeferredUntil: { [Op.ne]: null },
    [Op.and]: [
      literal(`EXISTS (SELECT 1 FROM Appointment a WHERE a.FK_Schedule = Schedule.id AND a.FK_Study = ${studyId})`),
      literal(`NOT EXISTS (SELECT 1 FROM Appointment a INNER JOIN Study s ON s.id = a.FK_Study
        WHERE a.FK_Schedule = Schedule.id AND (s.FK_Lab IS NULL OR s.FK_Lab <> ${labId}))`),
    ],
  };
  const familyWhere = familyScope(req);
  const { rows, count } = await model.schedule.findAndCountAll({
    attributes: ["id", "DeferredUntil", "DeferredNote"],
    where,
    include: [
      {
        model: model.family,
        attributes: ["id", "NamePrimary", "Email", "Phone", "NoMoreContact", "NextContactDate"],
        where: familyWhere,
      },
      {
        model: model.personnel,
        required: false,
        attributes: ["id", "Name"],
        where: { FK_Lab: labId, Retired: false, Active: true },
      },
    ],
    order: [["DeferredUntil", "ASC"], ["id", "ASC"]],
    limit,
    offset,
  });

  // Whole-queue summary for the tab title and the "due" badge on Revisit families.
  // Due = follow-up date reached and the family may be contacted today.
  const queue = await model.schedule.findAll({
    attributes: ["FK_Family", "DeferredUntil"],
    where,
    include: [{
      model: model.family,
      attributes: ["NoMoreContact", "NextContactDate"],
      where: familyWhere,
    }],
    raw: true,
    nest: true,
  });
  const summary = {
    families: new Set(queue.map((row) => row.FK_Family)).size,
    due: queue.filter((row) => row.DeferredUntil <= today && !Number(row.Family?.NoMoreContact) &&
      (!row.Family?.NextContactDate || row.Family.NextContactDate <= today)).length,
  };

  res.set("Cache-Control", "no-store");
  return res.json({ schedules: rows, today, pagination: { total: count }, summary });
});

// ─── SEARCH ─────────────────────────────────────────────────────────────
exports.search = asyncHandler(async (req, res) => {
  const queryString = { ...req.query };
  const pagination = parsePagination(req.query);
  
  if (queryString.AppointmentTimeAfter && queryString.AppointmentTimeBefore) {
    queryString.AppointmentTime = {
      [Op.between]: [new Date(queryString.AppointmentTimeAfter), new Date(queryString.AppointmentTimeBefore)]
    };
  } else if (queryString.AppointmentTimeAfter) {
    queryString.AppointmentTime = { [Op.gte]: new Date(queryString.AppointmentTimeAfter) };
  } else if (queryString.AppointmentTimeBefore) {
    queryString.AppointmentTime = { [Op.lte]: new Date(queryString.AppointmentTimeBefore) };
  }
  Object.assign(queryString, joinedFamilyScope(req));

  delete queryString.AppointmentTimeBefore;
  delete queryString.AppointmentTimeAfter;
  delete queryString.trainingMode;
  delete queryString.limit;
  delete queryString.offset;
  
  if (queryString.Email) {
    queryString["$Family.Email$"] = { [Op.like]: `${queryString.Email}%` };
  }
  delete queryString.Email;
  if (queryString.NamePrimary) {
    queryString["$Family.NamePrimary$"] = { [Op.like]: `${queryString.NamePrimary}%` };
  }
  delete queryString.NamePrimary;
  if (queryString.NameSecondary) {
    queryString["$Family.NameSecondary$"] = { [Op.like]: `${queryString.NameSecondary}%` };
  }
  delete queryString.NameSecondary;
  if (queryString.Phone) {
    queryString["$Family.Phone$"] = { [Op.like]: `${queryString.Phone}%` };
  }
  delete queryString.Phone;
  if (queryString.StudyName) { queryString["$Appointments.FK_Study$"] = queryString.StudyName; }
  delete queryString.StudyName;
  if (queryString.StudyId) { queryString["$Appointments.FK_Study$"] = queryString.StudyId; }
  delete queryString.StudyId;
  if (queryString.lab) { queryString["$Appointments.Study.FK_Lab$"] = queryString.lab; }
  delete queryString.lab;

  if (queryString.FamilyId) { queryString.FK_Family = queryString.FamilyId; }
  delete queryString.FamilyId;

  // Strip empty array filters — Sequelize translates [] to `IN ()` which is invalid SQL.
  if (Array.isArray(queryString.Status) && queryString.Status.length === 0) delete queryString.Status;
  if (Array.isArray(queryString["$Appointments.FK_Study$"]) && queryString["$Appointments.FK_Study$"].length === 0) delete queryString["$Appointments.FK_Study$"];

  const result = await scheduleService.searchSchedulesWithPagination(queryString, pagination);
  res.status(200).send(result);
});

exports.today = asyncHandler(async (req, res) => {
  const pagination = parsePagination(req.query);
  const queryString = {
    AppointmentTime: { [Op.between]: [moment().startOf("day").toDate(), moment().startOf("day").add(1, "days").toDate()] },
    ...joinedFamilyScope(req),
  };
  if (req.query.lab) queryString["$Appointments.Study.FK_Lab$"] = req.query.lab;
  
  const result = await scheduleService.searchSchedulesWithPagination(queryString, pagination);
  res.status(200).send(result);
});

exports.tomorrow = asyncHandler(async (req, res) => {
  const pagination = parsePagination(req.query);
  const endDate = moment().day() >= 5 ? moment().add(1, "weeks").weekday(2).startOf("day").toDate() : moment().add(2, "days").startOf("day").toDate();

  const queryString = {
    AppointmentTime: { [Op.between]: [moment().add(1, "days").startOf("day").toDate(), endDate] },
    ...joinedFamilyScope(req),
  };
  if (req.query.lab) queryString["$Appointments.Study.FK_Lab$"] = req.query.lab;
  
  const result = await scheduleService.searchSchedulesWithPagination(queryString, pagination);
  res.status(200).send(result);
});

exports.week = asyncHandler(async (req, res) => {
  const pagination = parsePagination(req.query);
  const queryString = {
    AppointmentTime: { [Op.between]: [moment().weekday(0).startOf("day").toDate(), moment().weekday(7).startOf("day").toDate()] },
    ...joinedFamilyScope(req),
  };
  if (req.query.lab) queryString["$Appointments.Study.FK_Lab$"] = req.query.lab;
  const result = await scheduleService.searchSchedulesWithPagination(queryString, pagination);
  res.status(200).send(result);
});

exports.searchFollowUps = asyncHandler(async (req, res) => {
  const pagination = parsePagination(req.query);
  const requester = await getRequester(req.userData?.id);
  if (!requester || (req.query.lab && Number(req.query.lab) !== Number(requester.FK_Lab))) {
    return res.status(403).send({ message: "Follow-ups are available only to active members of this lab." });
  }
  const labId = requester.FK_Lab;
  const today = momentTz.tz(await getEffectiveTimezone(labId)).format("YYYY-MM-DD");
  const queryString = {
    "$Family.NextContactDate$": { [Op.or]: [{ [Op.lte]: today }, { [Op.eq]: null }] },
    "$Family.NoMoreContact$": 0,
    Completed: 0,
    Status: { [Op.in]: ["TBD", "Rescheduling", "No Show"] },
    // Families deferred as "unavailable until a future date" must not be contacted
    // before that date; they re-appear in the list on it.
    DeferredUntil: { [Op.or]: [{ [Op.eq]: null }, { [Op.lte]: today }] },
    ...joinedFamilyScope(req),
  };
  // OnlineStudyOnly is intentionally not filtered here: these families already have a
  // schedule for a specific study, so follow-up must reach them whatever the study format.
  // Filter by lab via the appointment's study, not AssignedLab.
  // Families that "No Showed" have AssignedLab cleared by updateSchedule,
  // so using AssignedLab here would exclude all the families that need follow-up.
  queryString["$Appointments.Study.FK_Lab$"] = labId;
  const priorityIds = await require("../services/scheduleTimeOfferService").pendingFollowUpReplies(labId);
  const result = await scheduleService.searchFollowUpsWithPagination(queryString, pagination, priorityIds);
  res.status(200).send(result);
});

exports.upcoming = asyncHandler(async (req, res) => {
  const limit = parseInt(req.query.limit) || 7;
  const queryString = {
    AppointmentTime: { [Op.gte]: moment().toDate() },
    Status: "Confirmed",
    Completed: false,
    ...joinedFamilyScope(req),
  };
  if (req.query.lab) queryString["$Appointments.Study.FK_Lab$"] = req.query.lab;

  const schedules = await model.schedule.findAll({
    where: queryString,
    subQuery: false,
    include: [
      {
        model: model.appointment,
        include: [
          { model: model.child, attributes: ["id", "Name", "DoB", "Age", "Sex"] },
          {
            model: model.study,
            attributes: ["id", "StudyName", "FK_TestingRoom", "StudyType", "EmailTemplate", "IntroductionEmailSubject", "ReminderTemplate"],
          },
          { model: model.personnel, as: "PrimaryExperimenter", through: { model: model.experimenterAssignment }, attributes: ["id", "Name", "Email", "Calendar", "ZoomLink", "Initial"] },
          { model: model.personnel, as: "SecondaryExperimenter", through: { model: model.experimenterAssignment_2nd }, attributes: ["id", "Name", "Email", "Calendar", "ZoomLink", "Initial"] },
        ],
      },
      { model: model.family, attributes: ["id", "NamePrimary", "NameSecondary", "Phone", "Email"] }
    ],
    order: [["AppointmentTime", "ASC"]],
    limit: limit,
  });

  res.status(200).send(schedules);
});

// Public (unauthenticated) board shown on the login page so the department can
// allocate its participant parking spots. Only the minimum is exposed: caregiver
// first name + last initial, study/lab, and staff names and phone numbers. Online visits are
// dropped because they don't need parking.
const PARKING_BOARD_DAYS = 7;

function maskCaregiverName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Participant family";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

function staffContact(person) {
  if (!person) return null;
  return { name: person.Name || null, email: person.Email || null, phone: person.Phone || null };
}

function toParkingVisits(schedules, hidden = new Set()) {
  return schedules
    .map((schedule) => {
      const studies = (schedule.Appointments || [])
        .filter((appt) => appt.Study && appt.Study.StudyType !== "Online" && !hidden.has(appt.Study.Lab?.id))
        .map((appt) => ({
          studyName: appt.Study.StudyName,
          studyType: appt.Study.StudyType,
          labId: appt.Study.Lab ? appt.Study.Lab.id : null,
          lab: appt.Study.Lab ? appt.Study.Lab.LabName : null,
          lead: staffContact(appt.Study.PointofContact),
          experimenter: staffContact((appt.PrimaryExperimenter || [])[0]),
        }));
      return {
        id: schedule.id,
        time: schedule.AppointmentTime,
        caregiver: maskCaregiverName(schedule.Family && schedule.Family.NamePrimary),
        studies,
      };
    })
    .filter((visit) => visit.studies.length > 0);
}

// Excluded labs come from Settings (SystemSetting) when saved, otherwise
// from the PARKING_EXCLUDED_LABS environment variable (lab names).
async function toParkingLabs(labs) {
  const excluded = new Set(await operationsSettings.getParkingExcludedLabIds(labs));
  return labs.map((lab) => ({
    id: lab.id,
    name: lab.LabName,
    countsForParking: !excluded.has(lab.id),
  }));
}

exports.maskCaregiverName = maskCaregiverName;
exports.toParkingVisits = toParkingVisits;
exports.toParkingLabs = toParkingLabs;

exports.parkingSettings = asyncHandler(async (req, res) => {
  res.json(await operationsSettings.getParkingSettings());
});

exports.parkingBoard = asyncHandler(async (req, res) => {
  res.set?.("Cache-Control", "no-store");
  const { parkingEnabled, parkingOnLogin, parkingSpots } = await operationsSettings.getParkingSettings();
  if (!parkingEnabled || (!parkingOnLogin && !req.userData)) return res.sendStatus(403);
  const hidden = new Set(await operationsSettings.getParkingHiddenLabIds());
  const timeZone = await getGeneralTimezone();
  const start = momentTz.tz(timeZone).startOf("day");
  const end = start.clone().add(PARKING_BOARD_DAYS - 1, "days").endOf("day");
  // Staff emails are login names, so the public board leaves them out.
  const contactAttrs = ["id", "Name", "Phone", ...(req.userData ? ["Email"] : [])];

  const schedules = await model.schedule.findAll({
    where: {
      AppointmentTime: { [Op.between]: [start.toDate(), end.toDate()] },
      Status: "Confirmed",
      Completed: false,
      "$Family.TrainingSet$": false,
      "$Family.TrainingSessionId$": null,
    },
    subQuery: false,
    include: [
      {
        model: model.appointment,
        attributes: ["id"],
        include: [
          {
            model: model.study,
            attributes: ["id", "StudyName", "StudyType"],
            include: [
              { model: model.lab, attributes: ["id", "LabName"] },
              { model: model.personnel, as: "PointofContact", attributes: contactAttrs },
            ],
          },
          { model: model.personnel, as: "PrimaryExperimenter", through: { attributes: [] }, attributes: contactAttrs },
        ],
      },
      { model: model.family, attributes: ["id", "NamePrimary"] },
    ],
    order: [["AppointmentTime", "ASC"]],
  });

  const labs = await model.lab.findAll({ attributes: ["id", "LabName"], order: [["id", "ASC"]] });

  res.status(200).send({
    timeZone, parkingSpots,
    labs: await toParkingLabs(labs.filter(lab => !hidden.has(lab.id))),
    visits: toParkingVisits(schedules, hidden),
  });
});

// One chronological email history per schedule, across all of its conversations.
// Authorized exactly like a send: the requester's own lab (or an Admin) and a schedule of that lab.
exports.emailHistory = asyncHandler(async (req, res) => {
  const scheduleEmail = require("../services/scheduleEmailService");
  try {
    const labId = req.query.lab || req.userData?.lab;
    res.status(200).json(await scheduleEmail.timeline({ labId, scheduleId: req.query.id, userData: req.userData }));
  } catch (error) {
    if (!(error instanceof scheduleEmail.ScheduleEmailError)) throw error;
    res.status(error.status).json({ error: error.message, code: error.code });
  }
});

exports.remind = asyncHandler(async (req, res) => {
  // Bookkeeping write: silent so it does not bump updatedAt and reset the
  // auto-completion inactivity window (see docs/auto-completion-orphans-plan.md, C3).
  await model.schedule.update({ Reminded: 1 }, { where: { id: req.body.id }, silent: true });
  await log.createLog("Appointment Remind", req.body.User, `sent a reminding email for a study appointment (${req.body.id})`);
  res.status(200).send(await model.schedule.findOne({ where: { id: req.body.id } }));
});

exports.tyEmail = asyncHandler(async (req, res) => {
  const existing = await model.schedule.findOne({
    where: { id: req.body.id },
    attributes: ["id", "Status", "Completed"],
  });

  if (isCompletedConfirmed(existing)) {
    const labId = req.body.lab || req.userData?.lab;
    const allowed = await canUpdateCompletedConfirmedSchedules(labId);
    if (!allowed) {
      return res.status(403).json({
        message: "Editing completed confirmed schedules is disabled by lab settings.",
      });
    }
  }

  await model.schedule.update(withoutClosureFields(req.body), { where: { id: req.body.id } });
  await log.createLog("Appointment update", req.body.User, `sent a thank you email for study schedule (${req.body.id})`);
  res.status(200).send(await model.schedule.findOne({ where: { id: req.body.id } }));
});

exports.complete = asyncHandler(async (req, res) => {
  await model.schedule.update(withoutClosureFields(req.body), { where: { id: req.body.id } });
  await releaseFamilyLock(req.body.FK_Family, req.userData?.lab);
  
  await log.createLog("Appointment Complete", req.body.User, `marked the study appointment (${req.body.id}) as completed`);
  res.status(200).send(await model.schedule.findOne({ where: { id: req.body.id } }));
});

exports.delete = asyncHandler(async (req, res) => {
  await scheduleService.deleteSchedule(req.query.id, req.oAuth2Client);
  let User = typeof req.query.User === 'string' ? JSON.parse(req.query.User) : req.query.User;
  await log.createLog("Appointment Delete", User, `deleted a study appointment (${req.query.id})`);
  res.status(200).send("schedule deleted.");
});

exports.special = asyncHandler(async (req, res) => {
  const schedules = await scheduleService.searchSchedules(
    { "$Appointments.Study.FK_Lab$": 2 },
    { disablePagination: true }
  );
  
  for (const schedule of schedules) {
    for (const appointment of schedule.Appointments) {
      await model.appointment.update({ FK_Family: schedule.FK_Family }, { where: { id: appointment.id } });
    }
  }
  res.status(200).send(schedules);
});
