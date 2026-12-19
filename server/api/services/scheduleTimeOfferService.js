// Offer appointment times to a family with one Google Form per offer.
// See docs/google-forms-time-slot-offers-plan.md.
const { randomBytes } = require("crypto");
const moment = require("moment-timezone");
const { Op, UniqueConstraintError } = require("sequelize");
const model = require("../models/DRDB");
const { timeOfferEmail } = require("./timeOfferEmail");
const rules = require("./scheduleTimeOfferRules");
const forms = require("./googleFormsOffer");
const { getEffectiveTimezone } = require("./timezoneService");
const { getLabOAuth2Client, sendLabEmail } = require("../utils/emailUtil");

const { httpError } = rules;
const CURRENT = ["active", "responded"];
const STALE_RESERVATION_MS = 5 * 60 * 1000;
const MAX_EMAIL_ATTEMPTS = 5;
const FREEBUSY_URL = "https://www.googleapis.com/calendar/v3/freeBusy";

// ─── Loading ─────────────────────────────────────────────────────────

async function loadSchedule(scheduleId, labId, transaction) {
  const id = Number(scheduleId);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, "A valid schedule ID is required.");
  const schedule = await model.schedule.findByPk(id, {
    include: [
      { model: model.appointment, attributes: ["id", "FK_Study", "FK_Child"], include: [
        { model: model.study, attributes: ["id", "StudyName", "StudyType", "FK_TestingRoom", "FK_Lab"] },
        { model: model.child, attributes: ["id", "Name"] },
      ] },
      { model: model.family, attributes: ["id", "AssignedLab", "NamePrimary"] },
    ],
    transaction, lock: Boolean(transaction),
  });
  if (!schedule?.Appointments?.length || schedule.Appointments.some(
    (appointment) => !appointment.Study || Number(appointment.Study.FK_Lab) !== Number(labId)
  )) throw httpError(404, "Schedule not found in your lab.");
  return schedule;
}

async function resolveRoom(schedule, labId, transaction) {
  const studies = schedule.Appointments.map(({ Study }) => Study);
  const inPerson = studies.filter((study) => study.StudyType !== "Online");
  const ids = [...new Set(studies.map((study) => study.FK_TestingRoom))];
  if (ids.some((id) => !id)) throw httpError(409, "Set a testing room for every study.", { code: "NO_TESTING_ROOM" });
  if (new Set(inPerson.map((study) => study.FK_TestingRoom)).size > 1) {
    throw httpError(409, "Offer times requires a single shared in-person room.");
  }
  const rooms = await model.testingRoom.findAll({
    where: { id: { [Op.in]: ids }, FK_Lab: labId }, transaction, lock: Boolean(transaction),
  });
  if (rooms.length !== ids.length) throw httpError(409, "Choose a valid testing room in this lab for every study.");
  const target = (inPerson[0] || studies[0]).FK_TestingRoom;
  const { id, name, calendarId } = rooms.find((room) => room.id === target);
  return { online: !inPerson.length, room: { id, name, calendarId } };
}

async function busyIntervals(auth, calendarId, from, to, timeZone) {
  // Called directly: the shared googleapis options add Calendar-only query parameters.
  const { data } = await auth.request({
    url: FREEBUSY_URL,
    method: "POST",
    data: { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), timeZone, items: [{ id: calendarId }] },
  });
  const calendar = data.calendars?.[calendarId];
  if (!calendar || calendar.errors?.length) throw new Error("The room calendar could not be read.");
  return calendar.busy || [];
}

const MAX_DURATION_MS = 8 * 60 * 60 * 1000;
const BOOKED_STATUSES = ["Confirmed"];

const studyNames = (schedule) => [...new Set((schedule?.Appointments || [])
  .map((appointment) => appointment.Study?.StudyName).filter(Boolean))];

/** DRDB bookings and other families' offered times in this room around the slots. */
async function roomCommitments(labId, room, from, to, excludeScheduleId) {
  const bookedRows = await model.schedule.findAll({
    attributes: ["id", "AppointmentTime", "BookedDurationMinutes"],
    where: {
      Status: { [Op.in]: BOOKED_STATUSES },
      AppointmentTime: { [Op.gte]: new Date(from - MAX_DURATION_MS), [Op.lt]: new Date(to) },
      ...(excludeScheduleId ? { id: { [Op.ne]: excludeScheduleId } } : {}),
    },
    include: [{
      model: model.appointment, attributes: ["id"], required: true,
      include: [{
        model: model.study, attributes: ["StudyName"], required: true,
        where: { FK_Lab: labId, FK_TestingRoom: room.id, StudyType: { [Op.ne]: "Online" } },
      }],
    }],
  });
  const bookings = bookedRows.map((row) => {
    const start = new Date(row.AppointmentTime);
    return {
      scheduleId: row.id, studies: studyNames(row), start: start.toISOString(),
      end: new Date(start.getTime() + (row.BookedDurationMinutes || 60) * 60000).toISOString(),
    };
  });

  const offerRows = await model.scheduleTimeOffer.findAll({
    attributes: ["id", "FK_Schedule", "status", "selectedSlotId", "expiresAt"],
    where: {
      labId, testingRoomId: room.id, online: false, ActiveScheduleId: { [Op.ne]: null },
      status: { [Op.in]: CURRENT },
      ...(excludeScheduleId ? { FK_Schedule: { [Op.ne]: excludeScheduleId } } : {}),
    },
    include: [{
      model: model.scheduleTimeOfferSlot, as: "Slots", attributes: ["id", "startAt", "endAt"],
      where: { startAt: { [Op.lt]: new Date(to) }, endAt: { [Op.gt]: new Date(from) } },
    }],
  });
  const offerSchedules = offerRows.length ? await model.schedule.findAll({
    attributes: ["id"], where: { id: { [Op.in]: offerRows.map((offer) => offer.FK_Schedule) } },
    include: [{ model: model.appointment, attributes: ["id"], include: [{ model: model.study, attributes: ["StudyName"] }] }],
  }) : [];
  const namesBySchedule = new Map(offerSchedules.map((row) => [row.id, studyNames(row)]));
  const now = Date.now();
  const offered = offerRows.flatMap((offer) => offer.Slots
    // Once a family has answered, only the time they chose is still in play.
    .filter((slot) => offer.status === "active" ? +new Date(offer.expiresAt) > now : slot.id === offer.selectedSlotId)
    .map((slot) => ({
      scheduleId: offer.FK_Schedule, studies: namesBySchedule.get(offer.FK_Schedule) || [],
      start: new Date(slot.startAt).toISOString(), end: new Date(slot.endAt).toISOString(),
      status: offer.status === "responded" ? "chosen" : "offered", expiresAt: offer.expiresAt,
    })));
  return { bookings, offered };
}

/**
 * One result per slot: the combined room state (full, partial, unavailable,
 * or unknown) and the conflicts behind it, including other families' offered
 * times, which never appear on the calendar in version 1.
 */
async function roomAvailability(auth, room, slots, timeZone, { labId, excludeScheduleId } = {}) {
  if (!slots.length) return [];
  const from = Math.min(...slots.map((slot) => new Date(slot.startAt).getTime()));
  const to = Math.max(...slots.map((slot) => new Date(slot.endAt).getTime()));
  let busy = null;
  try {
    busy = await busyIntervals(auth, room.calendarId, from, to, timeZone);
  } catch (error) {
    console.warn("[time-offer] Room availability lookup failed", room.id, error.response?.status || error.message);
  }
  let commitments = null;
  if (labId) {
    try {
      commitments = await roomCommitments(labId, room, from, to, excludeScheduleId);
    } catch (error) {
      console.warn("[time-offer] Room conflict lookup failed", room.id, error.message);
    }
  }
  const occupied = [...(busy || []), ...(commitments?.bookings || [])];
  return slots.map((slot) => {
    const coverage = rules.classifyAvailability(slot.startAt, slot.endAt, occupied);
    // Known conflicts still matter during an outage. Only report a free
    // room when both sources could be checked.
    const state = coverage === "full" && (!busy || !commitments) ? "unknown" : coverage;
    return { state, conflicts: rules.slotConflicts(slot, { ...commitments, busy: busy || [] }) };
  });
}

const availabilityResult = (slot, check) => ({ input: slot.input, state: check.state, conflicts: check.conflicts });

async function checkAvailability({ scheduleId, labId, slots, durationMinutes, auth }) {
  const schedule = await loadSchedule(scheduleId, labId);
  const { online, room } = await resolveRoom(schedule, labId);
  const timeZone = await getEffectiveTimezone(labId);
  const duration = rules.parseDuration(durationMinutes);
  const parsed = rules.parseSlots(slots, timeZone, duration);
  if (online) return { online, room, timeZone, slots: parsed.map((slot) => ({ input: slot.input, state: "skipped", conflicts: [] })) };
  const checks = await roomAvailability(auth, room, parsed, timeZone, { labId, excludeScheduleId: schedule.id });
  return { online, room, timeZone, slots: parsed.map((slot, i) => availabilityResult(slot, checks[i])) };
}

// ─── Reactivation ────────────────────────────────────────────────────

/** Reopens an auto-rejected schedule and locks the family to the lab again. */
async function reactivateSchedule(schedule, labId, transaction) {
  const family = await model.family.findByPk(schedule.FK_Family, {
    attributes: ["id", "AssignedLab"], transaction, lock: true,
  });
  if (family?.AssignedLab && Number(family.AssignedLab) !== Number(labId)) {
    const other = await model.lab.findByPk(family.AssignedLab, { attributes: ["LabName"], transaction });
    return { ok: false, message: `The family is now assigned to ${other?.LabName || `lab ${family.AssignedLab}`}.` };
  }
  await model.schedule.update({
    Status: schedule.StatusBeforeClosure || "TBD",
    Completed: 0, ClosedBy: null, ClosedAt: null, StatusBeforeClosure: null,
  }, { where: { id: schedule.id }, transaction });
  if (family) await model.family.update({ AssignedLab: labId }, { where: { id: family.id }, transaction });
  return { ok: true };
}

// ─── Creating an offer ───────────────────────────────────────────────

async function reserve(scheduleId, labId, requester, values) {
  // A request that crashed mid-creation must not block the schedule forever.
  await model.scheduleTimeOffer.update({ status: "failed", ReservationKey: null, formState: "close-pending" }, {
    where: { ReservationKey: scheduleId, status: "creating", createdAt: { [Op.lt]: new Date(Date.now() - STALE_RESERVATION_MS) } },
  });
  try {
    return await model.scheduleTimeOffer.create({
      ...values, FK_Schedule: scheduleId, labId, ReservationKey: scheduleId, status: "creating", createdBy: requester.id,
    });
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw httpError(409, "Another offer for this schedule is being created. Wait a moment and reopen it.", { code: "OFFER_IN_PROGRESS" });
    }
    throw error;
  }
}

// Month-end dates clamp to the last day of the following month in lab time.
// Use a broad SQL cutoff for short months and daylight-saving transitions.
const formRemovalAt = offer => moment.tz(offer.createdAt, offer.timeZone).add(1, "month").toDate();
const settledStatuses = ["responded", "expired", "replaced", "withdrawn", "closed", "failed"];
const oldForms = () => ({
  formId: { [Op.ne]: null }, formState: "closed", status: { [Op.in]: settledStatuses },
  createdAt: { [Op.lte]: new Date(Date.now() - 27 * 86400000) },
});

async function removeOldForm(auth, offer) {
  if (!offer.formId || offer.formState !== "closed" || !settledStatuses.includes(offer.status) ||
      !offer.createdAt || !(formRemovalAt(offer) <= Date.now())) return;
  // A failed or inaccessible Drive request leaves the row eligible for retry.
  await forms.trashForm(auth, offer.formId);
  await model.scheduleTimeOffer.update({
    formState: "trashed", links: null, responderUrl: null, editUrl: null, prefillEntry: null,
  }, { where: { id: offer.id, labId: offer.labId, formId: offer.formId, formState: "closed" } });
}

const needsClosure = offer => !["closed", "trashed"].includes(offer.formState);
const queueClosure = offer => needsClosure(offer) ? { formState: "close-pending" } : {};

async function closeFormSafely(auth, offer) {
  if (!offer.formId || !needsClosure(offer)) return true;
  try {
    await forms.closeForm(auth, offer.formId);
    await model.scheduleTimeOffer.update({ formState: "closed" }, { where: { id: offer.id, formState: { [Op.ne]: "trashed" } } });
    return true;
  } catch (error) {
    // The polling job retries close-pending forms.
    console.warn("[time-offer] Could not close form; will retry", offer.id, error.response?.status || error.message);
    await model.scheduleTimeOffer.update({ formState: "close-pending" }, { where: { id: offer.id, formState: { [Op.notIn]: ["closed", "trashed"] } } });
    return false;
  }
}

async function createOffer({ scheduleId, labId, requester, requestId, previousId, previousStatus, slots, durationMinutes, replace = false, acceptRoomWarnings = false, auth }) {
  const schedule = await loadSchedule(scheduleId, labId);
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId)) throw httpError(400, "Invalid offer request ID.");
  const retry = await model.scheduleTimeOffer.findOne({ where: { labId, requestId } });
  if (retry) {
    if (retry.FK_Schedule === schedule.id && retry.createdBy === requester.id && retry.ActiveScheduleId === schedule.id) {
      return getOffer({ scheduleId, labId });
    }
    throw httpError(409, "This request has already been processed or is still running. Reopen the offer.", { code: "ACTIVE_OFFER" });
  }
  const timeZone = await getEffectiveTimezone(labId);
  const duration = rules.parseDuration(durationMinutes);
  const parsed = rules.parseSlots(slots, timeZone, duration);
  if (!rules.canOffer(schedule)) {
    throw httpError(409, "Times can be offered only on open TBD, Rescheduling or No Show schedules, or on TBD schedules closed as stale.");
  }
  const current = await model.scheduleTimeOffer.findOne({ where: { ActiveScheduleId: schedule.id } });
  if (replace ? !current || current.id !== previousId || current.status !== previousStatus : current) {
    throw httpError(409, "This schedule already has an offer. Reopen it, or replace it to send new times.", { code: "ACTIVE_OFFER" });
  }
  if (schedule.Family?.AssignedLab && Number(schedule.Family.AssignedLab) !== Number(labId)) {
    const other = await model.lab.findByPk(schedule.Family.AssignedLab, { attributes: ["LabName"] });
    throw httpError(409, `The family is now assigned to ${other?.LabName || "another lab"}, so this schedule cannot be reopened.`);
  }

  const { online, room } = await resolveRoom(schedule, labId);
  if (!online) {
    const checks = await roomAvailability(auth, room, parsed, timeZone, { labId, excludeScheduleId: schedule.id });
    if (checks.some((check) => check.state !== "full") && !acceptRoomWarnings) {
      throw httpError(409, "Room availability changed. Review the times before creating the form.", {
        code: "ROOM_CHANGED", availability: parsed.map((slot, i) => availabilityResult(slot, checks[i])),
      });
    }
  }

  const offer = await reserve(schedule.id, labId, requester, {
    requestId, recruiterId: schedule.ScheduledBy, durationMinutes: duration, testingRoomId: room.id, online,
    timeZone, expiresAt: rules.offerExpiry(parsed),
  });

  const placeHolds = !online && Boolean(room.calendarId);
  let form;
  try {
    form = await forms.createOfferForm(auth, parsed.map((slot) => slot.label), async (formId) => {
      const [saved] = await model.scheduleTimeOffer.update({ formId }, {
        where: { id: offer.id, ReservationKey: schedule.id, status: "creating" },
      });
      if (!saved) throw httpError(409, "The creation request expired.");
    }, formTitles(schedule));
  } catch (error) {
    await offer.update({ status: "failed", ReservationKey: null, formId: error.formId || null, formState: error.formId ? "close-pending" : "closed" });
    if (error.formId) await closeFormSafely(auth, offer);
    if (forms.isGoogleAuthError(error)) {
      throw httpError(424, "Google denied Forms access. Reconnect the lab's Google account in Settings.", { code: "RECONNECT_GOOGLE" });
    }
    console.error("[time-offer] Form creation failed", error.response?.status || error.message);
    throw httpError(502, error.code === "FORM_NOT_PUBLIC"
      ? "The Google Form is not open to signed-out families. Check the lab account's Forms sharing settings."
      : "Could not create the Google Form. Try again.");
  }

  let previous = null;
  try {
    await model.sequelize.transaction(async (transaction) => {
      const locked = await model.schedule.findByPk(schedule.id, { transaction, lock: true });
      if (!rules.canOffer(locked)) throw httpError(409, "The schedule changed while the form was being created.");
      previous = await model.scheduleTimeOffer.findOne({ where: { ActiveScheduleId: schedule.id }, transaction, lock: true });
      const reservation = await model.scheduleTimeOffer.findByPk(offer.id, { transaction, lock: true });
      const fresh = await loadSchedule(schedule.id, labId, transaction);
      const checked = await resolveRoom(fresh, labId, transaction);
      if (reservation?.ReservationKey !== schedule.id || reservation.status !== "creating" ||
          checked.room.id !== room.id || checked.room.calendarId !== room.calendarId || checked.online !== online ||
          fresh.FK_Family !== schedule.FK_Family || (fresh.Family?.AssignedLab && Number(fresh.Family.AssignedLab) !== Number(labId)) ||
          parsed.some((slot) => +slot.startAt <= Date.now())) {
        throw httpError(409, "The schedule, room or times changed. Review the offer again.");
      }
      if (previous?.id !== current?.id || previous?.status !== current?.status) throw httpError(409, "Another offer was saved for this schedule first.", { code: "ACTIVE_OFFER" });
      if (previous) {
        await previous.update({ status: "replaced", ActiveScheduleId: null, closedAt: new Date(), ...releaseIfHeld(previous),
          ...queueClosure(previous) }, { transaction });
      }
      if (locked.Status === "Rejected") {
        const result = await reactivateSchedule(locked, labId, transaction);
        if (!result.ok) throw httpError(409, `${result.message} This schedule cannot be reopened.`);
      }
      await model.scheduleTimeOfferSlot.bulkCreate(parsed.map((slot) => ({
        offerId: offer.id, startAt: slot.startAt, endAt: slot.endAt, timeZone, label: slot.label,
        // Persist IDs before contacting Calendar, including for a lost insert response.
        calendarEventId: placeHolds ? randomBytes(16).toString("hex") : null,
      })), { transaction });
      await offer.update({
        holdState: placeHolds ? "placing" : "none", holdCalendarId: placeHolds ? room.calendarId : null,
        ...form, status: "active", ReservationKey: null, ActiveScheduleId: schedule.id, formState: "open",
      }, { transaction });
    });
  } catch (error) {
    // Google created a form DRDB could not save: close the orphan.
    // A lost commit acknowledgement must not close a successfully activated form.
    const [failed] = await model.scheduleTimeOffer.update({
      status: "failed", ReservationKey: null, formId: form.formId, formState: "close-pending",
    }, { where: { id: offer.id, status: "creating" } });
    if (!failed) throw error;
    await closeFormSafely(auth, { id: offer.id, formId: form.formId, formState: "open" });
    throw error;
  }
  if (previous) {
    await closeFormSafely(auth, previous);
    await releaseHolds(auth, previous.id);
  }
  if (placeHolds) {
    try {
      await createHolds(auth, offer.id, room, schedule);
    } catch (error) {
      // The offer is already committed. The poller recovers interrupted placements.
      console.warn("[time-offer] Calendar placement interrupted", offer.id, error.message);
    }
  }
  return getOffer({ scheduleId: schedule.id, labId });
}

// ─── Tentative holds on the room calendar ────────────────────────────

// Google's classic event palette (what the Calendar API reports).
const EVENT_COLORS = {
  1: "#a4bdfc", 2: "#7ae7bf", 3: "#dbadff", 4: "#ff887c", 5: "#fbd75b", 6: "#ffb878",
  7: "#46d6db", 8: "#e1e1e1", 9: "#5484ed", 10: "#51b749", 11: "#dc2127",
};
const HOLD_COLOR_ORDER = ["8", "5", "3", "6", "7"];

const HOLD_LIFETIME_MS = 48 * 60 * 60 * 1000;
const OUTSTANDING_HOLDS = ["held", "ask", "kept"];
const holdDeadline = (offer) => new Date(+new Date(offer.createdAt) + HOLD_LIFETIME_MS);
const interruptedHolds = () => ({
  holdState: "placing", updatedAt: { [Op.lte]: new Date(Date.now() - STALE_RESERVATION_MS) },
});
const dueHolds = () => ({
  holdState: { [Op.in]: OUTSTANDING_HOLDS },
  createdAt: { [Op.lte]: new Date(Date.now() - HOLD_LIFETIME_MS) },
});

// Persist cleanup alongside the rejection, without changing form eligibility.
async function queueRejectedHolds(scheduleIds, transaction) {
  const where = { FK_Schedule: { [Op.in]: scheduleIds }, holdState: { [Op.in]: OUTSTANDING_HOLDS } };
  const [count] = await model.scheduleTimeOffer.update({ holdState: "release" }, { where, transaction });
  if (!count) return [];
  return model.scheduleTimeOffer.findAll({
    attributes: ["id", "labId"], raw: true, transaction,
    where: { ...where, holdState: "release" },
  });
}

async function removeQueuedHolds(offers) {
  for (const offer of offers) {
    try {
      await releaseHolds(getLabOAuth2Client(offer.labId), offer.id);
    } catch (error) {
      console.warn("[time-offer] Hold cleanup queued for retry", offer.id, error.message);
    }
  }
}

const releaseIfHeld = (offer) => (offer.holdState === "held" ? { holdState: "release" } : {});
const calendarApi = (auth) => require("googleapis").google.calendar({ version: "v3", auth });

function rgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  return match ? [0, 2, 4].map((i) => parseInt(match[1].slice(i, i + 2), 16)) : null;
}

/** An event color that stands out from the calendar's own color. */
async function holdColor(auth, calendarId) {
  let background = null;
  try {
    ({ data: { backgroundColor: background } } = await calendarApi(auth).calendarList.get({ calendarId }));
  } catch {
    // The room calendar may not be in the lab account's list; any color works then.
  }
  const base = rgb(background);
  if (!base) return HOLD_COLOR_ORDER[0];
  const distance = (id) => Math.hypot(...rgb(EVENT_COLORS[id]).map((v, i) => v - base[i]));
  return HOLD_COLOR_ORDER.find((id) => distance(id) > 120) ||
    HOLD_COLOR_ORDER.reduce((best, id) => (distance(id) > distance(best) ? id : best));
}

function formTitles(schedule) {
  return {
    // Anyone with the responder link can read this title.
    title: "Choose a study visit time",
    documentTitle: `DRDB offer · schedule #${schedule.id}`,
  };
}

/** One transparent, tentative event per offered time, so the room calendar shows them. */
async function createHolds(auth, offerId, room, schedule) {
  if (!room?.calendarId) return;
  const slots = await model.scheduleTimeOfferSlot.findAll({ where: { offerId }, order: [["startAt", "ASC"]] });
  let colorId;
  let failed = 0;
  let lastError = null;
  for (const slot of slots) {
    try {
      colorId ||= await holdColor(auth, room.calendarId);
      const { data } = await calendarApi(auth).events.insert({
        calendarId: room.calendarId,
        sendUpdates: "none",
        requestBody: {
          id: slot.calendarEventId,
          summary: "Tentative study visit",
          description: "Offered appointment time. " +
            "It expires after 48 hours or sooner if the family responds or the schedule is rejected or cancelled. It does not book the room.\n" +
            scheduleLink(schedule.id),
          start: { dateTime: new Date(slot.startAt).toISOString(), timeZone: slot.timeZone },
          end: { dateTime: new Date(slot.endAt).toISOString(), timeZone: slot.timeZone },
          status: "tentative",
          transparency: "transparent",
          colorId,
          extendedProperties: { private: { drdbOfferId: String(offerId), drdbSlotId: String(slot.id) } },
        },
      });
      if (data.id !== slot.calendarEventId) throw new Error("Calendar returned an unexpected event ID.");
    } catch (error) {
      failed++;
      lastError = error.response?.data?.error?.message || error.message;
      console.warn("[time-offer] Could not add a calendar hold", offerId, slot.id, error.response?.status || error.message);
    }
  }
  // Serialize finalization against booking, rejection, replacement and response
  // recording. A late insert acknowledgement must not restore a released hold.
  const remove = await model.sequelize.transaction(async transaction => {
    const fresh = await model.schedule.findByPk(schedule.id, { transaction, lock: true });
    const offer = await model.scheduleTimeOffer.findByPk(offerId, { transaction, lock: true });
    if (!offer || offer.holdState !== "placing") return false;
    let holdState = "release";
    if (!failed && holdDeadline(offer) > Date.now()) {
      if (fresh?.Status === "Confirmed" && ["active", "closed"].includes(offer.status)) holdState = "ask";
      else if (offer.status === "active" && rules.scheduleState(fresh) === "open") holdState = "held";
    }
    await offer.update({
      holdState,
      holdError: failed ? `Could not place all calendar holds. The batch was queued for removal. ${lastError}`.slice(0, 255) : null,
    }, { transaction });
    return holdState === "release";
  });
  if (remove) await releaseHolds(auth, offerId);
}

/** Removes the holds of an offer marked "release". Safe to repeat; polling retries failures. */
async function releaseHolds(auth, offerId) {
  const offer = await model.scheduleTimeOffer.findByPk(offerId, { attributes: ["id", "holdState", "holdCalendarId"] });
  if (offer?.holdState !== "release") return;
  const slots = await model.scheduleTimeOfferSlot.findAll({ where: { offerId, calendarEventId: { [Op.ne]: null } } });
  let left = 0;
  for (const slot of slots) {
    try {
      await calendarApi(auth).events.delete({ calendarId: offer.holdCalendarId, eventId: slot.calendarEventId, sendUpdates: "none" });
    } catch (error) {
      const status = Number(error.response?.status ?? error.code);
      if (![404, 410].includes(status)) {
        left++;
        console.warn("[time-offer] Could not remove a calendar hold; will retry", offerId, slot.id, status || error.message);
        continue;
      }
    }
    await slot.update({ calendarEventId: null });
  }
  if (!left) await model.scheduleTimeOffer.update({ holdState: "released" }, { where: { id: offerId, holdState: "release" } });
}

/** Holds still on the calendar for this schedule's offers, for the confirm prompt. */
async function scheduleHolds({ scheduleId, labId }) {
  const schedule = await loadSchedule(scheduleId, labId);
  const offers = await model.scheduleTimeOffer.findAll({
    where: { labId, FK_Schedule: schedule.id, holdState: { [Op.in]: ["held", "ask", "kept"] } },
    include: [{ model: model.scheduleTimeOfferSlot, as: "Slots", where: { calendarEventId: { [Op.ne]: null } } }],
  });
  return {
    count: offers.reduce((n, offer) => n + offer.Slots.length, 0),
    offers: offers.map((offer) => ({
      id: offer.id, status: offer.status, holdState: offer.holdState,
      slots: offer.Slots.map((slot) => ({ id: slot.id, label: slot.label })),
    })),
  };
}

/** Staff choose to remove the holds, or keep them (only asked once the offer is settled). */
async function decideHolds({ scheduleId, labId, remove, auth }) {
  const schedule = await loadSchedule(scheduleId, labId);
  const where = { labId, FK_Schedule: schedule.id };
  if (remove) {
    const offers = await model.scheduleTimeOffer.findAll({ where: { ...where, holdState: { [Op.in]: ["held", "ask", "kept"] } } });
    for (const offer of offers) {
      await model.scheduleTimeOffer.update({ holdState: "release" }, { where: { id: offer.id, holdState: offer.holdState } });
      await releaseHolds(auth, offer.id);
    }
  } else {
    await model.scheduleTimeOffer.update({ holdState: "kept" }, { where: { ...where, holdState: { [Op.in]: ["held", "ask"] } } });
  }
  return scheduleHolds({ scheduleId, labId });
}

// ─── Reading ─────────────────────────────────────────────────────────

function serialize(offer, extra = {}) {
  if (!offer) return null;
  const plain = offer.get ? offer.get({ plain: true }) : offer;
  const slots = (plain.Slots || []).sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
  return {
    id: plain.id,
    scheduleId: plain.FK_Schedule,
    status: plain.status,
    formState: plain.formState,
    formRemovalAt: formRemovalAt(plain),
    responderUrl: plain.responderUrl,
    editUrl: plain.editUrl,
    links: plain.links || [],
    replyHtml: plain.status === "active" ? timeOfferEmail(plain) : null,
    prefilled: Boolean(plain.prefillEntry),
    durationMinutes: plain.durationMinutes,
    online: Boolean(plain.online),
    timeZone: plain.timeZone,
    expiresAt: plain.expiresAt,
    createdAt: plain.createdAt,
    createdBy: plain.createdBy,
    slots: slots.map((slot) => ({ id: slot.id, startAt: slot.startAt, endAt: slot.endAt, label: slot.label })),
    response: plain.respondedAt ? {
      respondedAt: plain.respondedAt,
      slot: slots.find((slot) => slot.id === plain.selectedSlotId) || null,
      preferredText: plain.preferredText,
      familyNote: plain.familyNote || null,
      reactivated: Boolean(plain.reactivated),
      reactivationBlocked: plain.reactivationBlocked,
    } : null,
    notification: plain.respondedAt ? { recipientId: plain.notifyRecipientId, emailState: plain.emailState } : null,
    holds: {
      state: plain.holdState || "none",
      expiresAt: holdDeadline(plain),
      count: slots.filter((slot) => slot.calendarEventId).length,
      error: plain.holdError || null,
    },
    ...extra,
  };
}

async function getOffer({ scheduleId, labId, requesterId }) {
  const schedule = await loadSchedule(scheduleId, labId);
  const offer = await model.scheduleTimeOffer.findOne({
    where: { labId, FK_Schedule: schedule.id, status: { [Op.notIn]: ["creating", "failed"] } },
    include: [{ model: model.scheduleTimeOfferSlot, as: "Slots" }],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
  });
  const [room, timeZone] = await Promise.all([
    resolveRoom(schedule, labId).then((value) => ({ ...value, error: null }), (error) => ({ error: error.message })),
    getEffectiveTimezone(labId),
  ]);
  if (offer && requesterId && offer.status === "responded" && !offer.badgeSeenAt &&
      Number(offer.notifyRecipientId) === Number(requesterId)) {
    await offer.update({ badgeSeenAt: new Date() });
  }
  return {
    canOffer: rules.canOffer(schedule),
    scheduleStatus: schedule.Status,
    timeZone,
    room: room.room || null,
    online: room.online ?? false,
    roomError: room.error,
    formsReady: forms.hasFormsScopes(labId) !== false,
    offer: serialize(offer, { current: Boolean(offer?.ActiveScheduleId) }),
  };
}

async function findLabOffer(offerId, labId) {
  const offer = await model.scheduleTimeOffer.findOne({
    where: { id: Number(offerId), labId },
    include: [{ model: model.scheduleTimeOfferSlot, as: "Slots" }],
  });
  if (!offer) throw httpError(404, "Offer not found in your lab.");
  return offer;
}

async function withdrawOffer({ offerId, labId, auth }) {
  const offer = await findLabOffer(offerId, labId);
  if (!offer.ActiveScheduleId || !CURRENT.includes(offer.status)) throw httpError(409, "This offer is already closed.");
  const [changed] = await model.scheduleTimeOffer.update({
    status: "withdrawn", ActiveScheduleId: null, closedAt: new Date(),
    ...queueClosure(offer), ...releaseIfHeld(offer),
  }, { where: { id: offer.id, status: offer.status, ActiveScheduleId: offer.FK_Schedule } });
  if (!changed) throw httpError(409, "The offer changed. Reopen it before withdrawing.");
  await closeFormSafely(auth, offer);
  await releaseHolds(auth, offer.id);
  return serialize(await findLabOffer(offerId, labId));
}

async function markSeen({ offerId, labId, requesterId }) {
  await model.scheduleTimeOffer.update({ badgeSeenAt: new Date() }, {
    where: { id: Number(offerId), labId, notifyRecipientId: requesterId, badgeSeenAt: null },
  });
}

/** Rechecks the room for the time the family chose, before staff book it. */
async function bookingCheck({ offerId, labId, auth }) {
  const offer = await findLabOffer(offerId, labId);
  const slot = offer.Slots.find((item) => item.id === offer.selectedSlotId);
  if (!slot) throw httpError(409, "The family has not chosen one of the offered times.");
  const source = await loadSchedule(offer.FK_Schedule, labId);
  const current = await resolveRoom(source, labId);
  if (!offer.ActiveScheduleId || offer.status !== "responded" || rules.scheduleState(source) !== "open" ||
      +new Date(slot.startAt) <= Date.now() || current.online !== Boolean(offer.online) || current.room.id !== offer.testingRoomId) {
    throw httpError(409, "This time or room is no longer valid. Review the schedule and offer new times.");
  }
  if (offer.online) return { state: "skipped", slot: { id: slot.id, label: slot.label, startAt: slot.startAt } };
  const room = await model.testingRoom.findOne({ where: { id: offer.testingRoomId, FK_Lab: labId } });
  if (!room) return { state: "unknown", slot: { id: slot.id, label: slot.label, startAt: slot.startAt } };
  const [{ state, conflicts }] = await roomAvailability(auth, room, [slot], offer.timeZone, {
    labId, excludeScheduleId: offer.FK_Schedule,
  });
  await recordBookingCheck(offer, slot, room, state);
  return { state, conflicts, room: { id: room.id, name: room.name }, slot: { id: slot.id, label: slot.label, startAt: slot.startAt } };
}

const isTaken = (state) => state === "partial" || state === "unavailable";
const isKnown = (state) => state === "full" || isTaken(state);

/** Log the booking-time room check. Logging never blocks booking. */
async function recordBookingCheck(offer, slot, room, state) {
  try {
    // Lock the parent even on the first check, when no metrics row exists yet.
    await model.sequelize.transaction(async (transaction) => {
      const options = { transaction, lock: true };
      if (!await model.scheduleTimeOffer.findByPk(offer.id, options)) return;
      const key = { labId: offer.labId, offerId: offer.id, slotId: slot.id };
      const last = await model.scheduleTimeOfferBookingCheck.findOne({ where: key, ...options });
      // Older rows have only state. Preserve that observation on upgrade.
      const firstKnownState = last?.firstKnownState || [last?.state, state].find(isKnown) || null;
      const everTaken = Boolean(last?.everTaken || isTaken(last?.state) || isTaken(state));
      await model.scheduleTimeOfferBookingCheck.upsert({
        ...key, testingRoomId: room.id, slotStartAt: slot.startAt, state, firstKnownState, everTaken,
      }, { transaction });
    });
  } catch (error) {
    console.error("[schedule-time-offers] booking check log failed:", error.message);
  }
}

/** How often a chosen room time was taken by booking, over the last `days`. */
async function bookingCheckSummary({ labId, days }) {
  const span = Math.min(Math.max(Number(days) || 90, 1), 730);
  const since = new Date(Date.now() - span * 24 * 60 * 60 * 1000);
  const rows = await model.scheduleTimeOfferBookingCheck.findAll({
    attributes: ["state", "firstKnownState", "everTaken"], where: { labId, updatedAt: { [Op.gte]: since } }, raw: true,
  });
  const counts = { full: 0, partial: 0, unavailable: 0, unknown: 0 };
  let known = 0, everTaken = 0, initiallyTaken = 0;
  for (const row of rows) {
    counts[row.state]++;
    const first = row.firstKnownState || row.state;
    if (!isKnown(first)) continue;
    known++;
    if (isTaken(first)) initiallyTaken++;
    if (row.everTaken || isTaken(first) || isTaken(row.state)) everTaken++;
  }
  return {
    days: span, since, checked: rows.length, ...counts, known, everTaken, initiallyTaken,
    takenRate: known ? everTaken / known : null,
  };
}

const OPEN_SCHEDULE = { Status: { [Op.in]: rules.OPEN_STATUSES }, Completed: { [Op.or]: [0, null] } };

// The shared Follow-ups queue tracks outstanding work, independently of
// who received or opened the notification. Keep newest responses first.
async function pendingFollowUpReplies(labId) {
  const replies = await model.scheduleTimeOffer.findAll({
    attributes: ["ActiveScheduleId"], raw: true,
    where: { labId, status: "responded", ActiveScheduleId: { [Op.ne]: null } },
    order: [["respondedAt", "DESC"], ["id", "DESC"]],
  });
  return replies.map(row => Number(row.ActiveScheduleId)).filter(id => Number.isSafeInteger(id) && id > 0);
}

async function badges({ labId, requesterId }) {
  const [personal, pending] = await Promise.all([
    model.scheduleTimeOffer.findAll({
      attributes: ["FK_Schedule", "reactivationBlocked"],
      where: { labId, notifyRecipientId: requesterId, status: "responded", badgeSeenAt: null },
    }),
    pendingFollowUpReplies(labId),
  ]);
  const followUps = { working: [], training: [] };
  const ids = new Set([...pending, ...personal.map(offer => offer.FK_Schedule)]);
  if (!ids.size) return { count: 0, scheduleIds: [], followUps };

  const today = moment.tz(await getEffectiveTimezone(labId)).format("YYYY-MM-DD");
  const open = await model.schedule.findAll({
    attributes: ["id", "DeferredUntil", "Completed"],
    where: { id: { [Op.in]: [...ids] }, ...OPEN_SCHEDULE },
    include: [
      { model: model.family, attributes: ["NoMoreContact", "TrainingSet"] },
      { model: model.appointment, attributes: [], required: true, include: [
        { model: model.study, attributes: [], required: true, where: { FK_Lab: labId } },
      ] },
    ],
  });
  const byId = new Map(open.map(row => [row.id, row]));
  for (const id of pending) {
    const row = byId.get(id);
    if (row?.Completed == null || row.Family?.NoMoreContact !== 0 || row.DeferredUntil > today) continue;
    followUps[row.Family.TrainingSet ? "training" : "working"].push(id);
  }
  // Personal notifications can also include replies that need manual reactivation.
  const scheduleIds = [...new Set(personal.filter(offer => byId.has(offer.FK_Schedule) || offer.reactivationBlocked)
    .map(offer => offer.FK_Schedule))];
  return { count: scheduleIds.length, scheduleIds, followUps };
}

/** Current offer per schedule, for the schedule table. */
async function summaries({ labId, scheduleIds, requesterId }) {
  const ids = [...new Set((scheduleIds || []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, 200);
  if (!ids.length) return {};
  const offers = await model.scheduleTimeOffer.findAll({
    attributes: ["id", "FK_Schedule", "status", "expiresAt", "respondedAt", "selectedSlotId", "preferredText", "notifyRecipientId", "badgeSeenAt"],
    where: { labId, [Op.or]: [
      { ActiveScheduleId: { [Op.in]: ids } },
      { FK_Schedule: { [Op.in]: ids }, status: "responded", reactivationBlocked: { [Op.ne]: null } },
    ] },
    order: [["id", "ASC"]],
  });
  return Object.fromEntries(offers.map((offer) => [offer.FK_Schedule, {
    id: offer.id,
    status: offer.status,
    expiresAt: offer.expiresAt,
    respondedAt: offer.respondedAt,
    selected: Boolean(offer.selectedSlotId),
    preferred: Boolean(offer.preferredText),
    unseen: offer.status === "responded" && !offer.badgeSeenAt && Number(offer.notifyRecipientId) === Number(requesterId),
  }]));
}

// ─── Schedule changes and polling ────────────────────────────────────

// A confirmed booking asks staff about the holds; any other ending removes them.
async function finish(offer, status, transaction, schedule) {
  const confirmed = status === "closed" && schedule?.Status === "Confirmed";
  await offer.update({
    status, ActiveScheduleId: null, closedAt: new Date(),
    ...(offer.holdState === "held" ? { holdState: confirmed ? "ask" : "release" } : {}),
    ...queueClosure(offer),
  }, { transaction });
}

// Never infer expiry from a clock check alone. Only a complete read started
// after the deadline can settle an unanswered offer.
async function reconcileOffer(offer, schedule, auth) {
  // Calendar cleanup is independent of Forms reads, including failed final reads.
  if (OUTSTANDING_HOLDS.includes(offer.holdState) &&
      (holdDeadline(offer) <= Date.now() || rules.scheduleState(schedule) === "auto-rejected")) {
    await model.scheduleTimeOffer.update({ holdState: "release" }, {
      where: { id: offer.id, holdState: { [Op.in]: OUTSTANDING_HOLDS } },
    });
    await offer.reload();
  }
  if (auth && offer.holdState === "release") {
    await releaseHolds(auth, offer.id);
    await offer.reload();
  }
  if (!CURRENT.includes(offer.status)) return;
  const closed = rules.scheduleState(schedule) === "closed";
  if (offer.status === "active" && !closed) {
    const finalRead = Date.now() >= new Date(offer.expiresAt).getTime();
    if (!auth || !offer.formId) return;
    if (finalRead && offer.formState !== "closed") await closeFormSafely(auth, offer);
    await recordResponse(offer, auth, finalRead);
    await offer.reload();
    return;
  }
  if (closed || offer.status === "responded" && rules.scheduleState(schedule) !== "open") {
    await model.sequelize.transaction(async (transaction) => {
      const fresh = await model.schedule.findByPk(offer.FK_Schedule, { transaction, lock: true });
      const locked = await model.scheduleTimeOffer.findByPk(offer.id, { transaction, lock: true });
      if (!locked?.ActiveScheduleId) return;
      const state = rules.scheduleState(fresh);
      if (state === "closed" || (locked.status === "responded" && state !== "open")) {
        await finish(locked, "closed", transaction, fresh);
      }
    });
    await offer.reload();
  }
}

/** Called after a schedule is updated or deleted. Never throws. */
async function onScheduleChanged(scheduleId) {
  try {
    const offer = await model.scheduleTimeOffer.findOne({ where: { ActiveScheduleId: Number(scheduleId) } });
    if (!offer) return;
    const schedule = await model.schedule.findByPk(offer.FK_Schedule);
    const before = offer.status;
    await reconcileOffer(offer, schedule, offer.status === "active" && Date.now() >= +new Date(offer.expiresAt) ? getLabOAuth2Client(offer.labId) : null);
    if (offer.status !== before || offer.formState === "close-pending") {
      await closeFormSafely(getLabOAuth2Client(offer.labId), offer);
    }
    await releaseHolds(getLabOAuth2Client(offer.labId), offer.id);
  } catch (error) {
    console.warn("[time-offer] Schedule change follow-up failed; the polling job will retry", scheduleId, error.message);
  }
}

async function resolveRecipient(offer, schedule) {
  const attributes = ["id", "Name", "Email", "Role", "FK_Lab", "Retired", "Active"];
  const [recruiter, creator, managers] = await Promise.all([
    schedule?.ScheduledBy ? model.personnel.findByPk(schedule.ScheduledBy, { attributes }) : null,
    model.personnel.findByPk(offer.createdBy, { attributes }),
    model.personnel.findAll({ attributes, where: { FK_Lab: offer.labId, Role: { [Op.in]: ["Lab manager", "PI", "Admin"] } } }),
  ]);
  return rules.pickRecipient({ recruiter, creator, managers }, offer.labId);
}

async function recordResponse(offer, auth, finalRead) {
  const responses = await forms.listResponses(auth, offer.formId);
  const slots = await model.scheduleTimeOfferSlot.findAll({ where: { offerId: offer.id } });
  const picked = rules.pickResponse(responses, {
    choiceQuestionId: offer.choiceQuestionId, preferredQuestionId: offer.preferredQuestionId,
    dateQuestionId: offer.dateQuestionId, fromQuestionId: offer.fromQuestionId, toQuestionId: offer.toQuestionId,
    slots, createdAt: offer.createdAt, expiresAt: offer.expiresAt,
  });
  if (!picked && !finalRead) return false;
  let recorded = false;
  await model.sequelize.transaction(async (transaction) => {
    const schedule = await model.schedule.findByPk(offer.FK_Schedule, { transaction, lock: true });
    const locked = await model.scheduleTimeOffer.findByPk(offer.id, { transaction, lock: true });
    if (!locked || locked.status !== "active" || locked.ActiveScheduleId !== offer.FK_Schedule) return;
    if (rules.scheduleState(schedule) === "closed") return finish(locked, "closed", transaction, schedule);
    if (!picked) return finish(locked, "expired", transaction, schedule);

    const recipient = await resolveRecipient(locked, schedule);
    let reactivation = { ok: false, message: null };
    if (rules.scheduleState(schedule) === "auto-rejected") {
      reactivation = await reactivateSchedule(schedule, locked.labId, transaction);
    }
    await locked.update({
      status: "responded", responseId: picked.responseId, respondedAt: picked.respondedAt,
      selectedSlotId: picked.slotId, preferredText: picked.preferredText, familyNote: picked.familyNote,
      reactivated: reactivation.ok, reactivationBlocked: reactivation.ok ? null : reactivation.message,
      notifyRecipientId: recipient?.person.id || null, emailState: recipient ? "pending" : "unassigned",
      ...releaseIfHeld(locked),
      ...queueClosure(locked),
      // An offer whose schedule could not be reopened is no longer current.
      ...(reactivation.message ? { ActiveScheduleId: null } : {}),
    }, { transaction });
    recorded = true;
  });
  await releaseHolds(auth, offer.id);
  return recorded;
}

function scheduleLink(scheduleId) {
  const base = (process.env.URL || "http://localhost:8080").replace(/\/+$/, "");
  return `${base}/#/appointment?offerSchedule=${encodeURIComponent(scheduleId)}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]);
}

async function sendNotification(offer) {
  const claimed = await model.scheduleTimeOffer.update({ emailState: "sending" }, {
    where: { id: offer.id, emailState: { [Op.in]: ["pending", "failed"] }, emailAttempts: { [Op.lt]: MAX_EMAIL_ATTEMPTS }, notifyRecipientId: { [Op.ne]: null } },
  });
  if (!claimed[0]) return;
  let sending = false;
  let accepted = false;
  try {
    const [recipient, lab, slot, schedule] = await Promise.all([
      model.personnel.findByPk(offer.notifyRecipientId, { attributes: ["id", "Name", "Email", "FK_Lab", "Active", "Retired"] }),
      model.lab.findByPk(offer.labId, { attributes: ["id", "LabName", "Email"] }),
      offer.selectedSlotId ? model.scheduleTimeOfferSlot.findByPk(offer.selectedSlotId) : null,
      model.schedule.findByPk(offer.FK_Schedule, { include: [{ model: model.appointment, attributes: ["id"], include: [{ model: model.study, attributes: ["StudyName"] }] }] }),
    ]);
    if (!rules.isActivePerson(recipient, offer.labId)) {
      await model.scheduleTimeOffer.update({ emailState: "unassigned", notifyRecipientId: null, badgeSeenAt: null }, {
        where: { id: offer.id, emailState: "sending" },
      });
      return;
    }
    if (!recipient.Email || !lab?.Email) throw new Error("Missing recipient or lab email.");
    const studies = [...new Set((schedule?.Appointments || []).map((a) => a.Study?.StudyName).filter(Boolean))].join(", ");
    const when = moment(offer.respondedAt).tz(offer.timeZone).format("MMM D, YYYY [at] h:mm A z");
    const answer = slot
      ? `<p>They chose <strong>${escapeHtml(slot.label)}</strong>.</p>`
      : `<p>None of the offered times worked. Review the response in DRDB.</p>`;
    const notes = [
      offer.familyNote
        ? `<div style="margin:16px 0;padding:12px 16px;border-left:4px solid #1565c0;background:#eff6ff;color:#172b46">` +
          `<strong>Note from the family</strong><div style="margin-top:6px;line-height:1.5;overflow-wrap:anywhere">` +
          escapeHtml(offer.familyNote).replace(/\r\n?|\n/g, "<br>") + "</div></div>"
        : "",
      offer.reactivated ? "<p>The schedule had been closed as stale, so DRDB restored its previous status.</p>" : "",
      offer.reactivationBlocked ? `<p>The schedule had been closed as stale and could not be reopened: ${escapeHtml(offer.reactivationBlocked)}</p>` : "",
    ].join("");
    const htmlBody = `<p>Hi ${escapeHtml(recipient.Name?.split(" ")[0] || "there")},</p>` +
      `<p>A family responded to the times you offered for schedule #${offer.FK_Schedule}${studies ? ` (${escapeHtml(studies)})` : ""} on ${escapeHtml(when)}.</p>` +
      answer + notes +
      `<p><a href="${escapeHtml(scheduleLink(offer.FK_Schedule))}">Open the schedule in DRDB</a> to follow up or book the appointment. ` +
      "A response does not book anything until you confirm it.</p>";
    const auth = getLabOAuth2Client(offer.labId);
    sending = true;
    await sendLabEmail(auth, {
      from: `${lab.LabName}<${lab.Email}>`,
      to: `${recipient.Name}<${recipient.Email}>`,
      subject: slot ? "A family chose an appointment time" : "A family declined the offered times",
      htmlBody,
      lab: { id: lab.id, LabName: lab.LabName, Email: lab.Email },
      layout: { category: "Staff notification" },
    });
    accepted = true;
    await model.scheduleTimeOffer.update({ emailState: "sent" }, { where: { id: offer.id } });
  } catch (error) {
    const status = Number(error.response?.status ?? error.code);
    const rejected = status >= 400 && status < 500 && status !== 408;
    const emailState = accepted ? "sent" : sending && !rejected ? "review" : "failed";
    console.warn("[time-offer] Notification delivery", offer.id, emailState, error.response?.status || error.name);
    await model.scheduleTimeOffer.update({ emailState, emailAttempts: offer.emailAttempts + 1 }, {
      where: { id: offer.id, emailState: "sending" },
    });
  }
}

// A page refresh and the scheduler can encounter the same open forms.
const pollingLabs = new Map();
function pollLab(labId) {
  const key = Number(labId);
  if (!pollingLabs.has(key)) {
    pollingLabs.set(key, runLabPoll(key).finally(() => pollingLabs.delete(key)));
  }
  return pollingLabs.get(key);
}

async function runLabPoll(labId) {
  let complete = true;
  let auth;
  try {
    auth = getLabOAuth2Client(labId);
  } catch (error) {
    console.warn("[time-offer] No Google connection for lab", labId);
    return false;
  }
  const offers = await model.scheduleTimeOffer.findAll({
    where: { labId, [Op.or]: [{ status: "responded", emailState: "unassigned" }, { status: "active" }, { formState: "close-pending" }, { ActiveScheduleId: { [Op.ne]: null } }, { holdState: "release" }, dueHolds(), interruptedHolds(), oldForms()] },
  });
  for (const offer of offers) {
    try {
      if (offer.holdState === "placing" && Date.now() - +new Date(offer.updatedAt) >= STALE_RESERVATION_MS) {
        await model.scheduleTimeOffer.update({
          holdState: "release", holdError: "Calendar placement was interrupted. The tentative events were scheduled for removal.",
        }, { where: { id: offer.id, holdState: "placing" } });
        await offer.reload();
      }
      if (CURRENT.includes(offer.status) || OUTSTANDING_HOLDS.includes(offer.holdState)) {
        const schedule = await model.schedule.findByPk(offer.FK_Schedule);
        await reconcileOffer(offer, schedule, auth);
      }
      if (offer.status === "responded" && offer.emailState === "unassigned") {
        const recipient = await resolveRecipient(offer, await model.schedule.findByPk(offer.FK_Schedule));
        if (recipient) {
          await model.scheduleTimeOffer.update({ notifyRecipientId: recipient.person.id, emailState: "pending" }, {
            where: { id: offer.id, status: "responded", emailState: "unassigned" },
          });
        }
      }
      if (offer.formState === "close-pending") await closeFormSafely(auth, offer);
      if (offer.holdState === "release") await releaseHolds(auth, offer.id);
      await removeOldForm(auth, offer);
    } catch (error) {
      if (offer.status === "active") complete = false;
      console.warn("[time-offer] Polling failed for offer", offer.id, error.response?.status || error.message);
    }
  }
  const unsent = await model.scheduleTimeOffer.findAll({
    where: { labId, emailState: { [Op.in]: ["pending", "failed"] }, emailAttempts: { [Op.lt]: MAX_EMAIL_ATTEMPTS }, notifyRecipientId: { [Op.ne]: null } },
  });
  for (const offer of unsent) await sendNotification(offer);
  return complete;
}

/** Scheduled job: every lab with an open form, a current offer, or an unsent notification. */
async function pollAll() {
  // A worker may have stopped after Gmail accepted the message.
  await model.scheduleTimeOffer.update({ emailState: "review" }, {
    where: { emailState: "sending", updatedAt: { [Op.lt]: new Date(Date.now() - 30 * 60000) } },
  });
  await model.scheduleTimeOffer.update({ status: "failed", ReservationKey: null, formState: "close-pending" }, {
    where: { status: "creating", createdAt: { [Op.lt]: new Date(Date.now() - STALE_RESERVATION_MS) } },
  });
  await model.scheduleTimeOffer.update({ formState: "closed" }, {
    where: { status: "failed", formId: null, formState: "close-pending" },
  });
  const rows = await model.scheduleTimeOffer.findAll({
    attributes: ["labId"],
    where: { [Op.or]: [
      { status: "responded", emailState: "unassigned" },
      { status: "active" }, { formState: "close-pending" }, { ActiveScheduleId: { [Op.ne]: null } },
      { emailState: { [Op.in]: ["pending", "failed"] }, emailAttempts: { [Op.lt]: MAX_EMAIL_ATTEMPTS } },
      { holdState: "release" }, dueHolds(), interruptedHolds(), oldForms(),
    ] },
    group: ["labId"],
  });
  for (const { labId } of rows) await pollLab(labId);
}

async function applyBooking(input, labId, transaction, requesterId) {
  delete input.BookedDurationMinutes;
  const ref = input.offerBooking;
  if (!ref || input.Status !== "Confirmed") return;
  const requester = await require("./reengagementService").getRequester(requesterId, transaction);
  if (!requester || Number(requester.FK_Lab) !== Number(labId)) throw httpError(403, "Lab membership required.");
  const source = await loadSchedule(ref.scheduleId, labId, transaction);
  const offer = await model.scheduleTimeOffer.findOne({
    where: { id: ref.offerId, labId, ActiveScheduleId: source.id, status: "responded", selectedSlotId: ref.slotId },
    transaction, lock: true,
  });
  const slot = offer && await model.scheduleTimeOfferSlot.findOne({
    where: { id: ref.slotId, offerId: offer.id }, transaction, lock: true,
  });
  const { online, room } = await resolveRoom(source, labId, transaction);
  const matches = input.Appointments.every((a) => source.Appointments.some((old) =>
    Number(a.id) === old.id && Number(a.FK_Study) === old.FK_Study && Number(a.FK_Child) === old.FK_Child));
  if (source.Family?.AssignedLab && Number(source.Family.AssignedLab) !== Number(labId)) throw httpError(409, "Family assigned to another lab.");
  if (!slot || !matches || !input.Appointments.length || rules.scheduleState(source) !== "open" ||
      (input.id && Number(input.id) !== source.id) || Number(input.FK_Family) !== source.FK_Family ||
      online !== Boolean(offer.online) || room.id !== offer.testingRoomId ||
      +new Date(slot.startAt) <= Date.now() || +new Date(slot.startAt) !== +input.AppointmentTime ||
      +new Date(slot.endAt) - +new Date(slot.startAt) !== offer.durationMinutes * 60000) {
    throw httpError(409, "The selected time or schedule changed. Reopen the offer before booking.");
  }
  input.BookedDurationMinutes = offer.durationMinutes;
  await finish(offer, "closed", transaction, { Status: "Confirmed" });
}

module.exports = {
  scheduleHolds,
  decideHolds,
  releaseHolds,
  queueRejectedHolds,
  removeQueuedHolds,
  holdColor,
  formTitles,
  checkAvailability,
  createOffer,
  getOffer,
  withdrawOffer,
  markSeen,
  bookingCheck,
  bookingCheckSummary,
  badges,
  pendingFollowUpReplies,
  summaries,
  onScheduleChanged,
  pollLab,
  pollAll,
  applyBooking,
  reconcileOffer,
};
