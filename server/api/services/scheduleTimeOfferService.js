// Offer appointment times to a family with one Google Form per offer.
// See docs/google-forms-time-slot-offers-plan.md.
const moment = require("moment-timezone");
const { Op, UniqueConstraintError } = require("sequelize");
const model = require("../models/DRDB");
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
      { model: model.family, attributes: ["id", "AssignedLab"] },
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

async function closeFormSafely(auth, offer) {
  if (!offer.formId || offer.formState === "closed") return true;
  try {
    await forms.closeForm(auth, offer.formId);
    await model.scheduleTimeOffer.update({ formState: "closed" }, { where: { id: offer.id } });
    return true;
  } catch (error) {
    // The polling job retries close-pending forms.
    console.warn("[time-offer] Could not close form; will retry", offer.id, error.response?.status || error.message);
    await model.scheduleTimeOffer.update({ formState: "close-pending" }, { where: { id: offer.id, formState: { [Op.ne]: "closed" } } });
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
    throw httpError(409, "Times can be offered only on open TBD or Rescheduling schedules, or on TBD schedules closed as stale.");
  }
  const current = await model.scheduleTimeOffer.findOne({ where: { ActiveScheduleId: schedule.id } });
  if (replace ? !current || current.id !== previousId || current.status !== previousStatus : current) {
    throw httpError(409, "This schedule already has an offer. Reopen it, or replace it to send new times.", { code: "ACTIVE_OFFER" });
  }
  if (schedule.Status === "Rejected" && schedule.Family?.AssignedLab && Number(schedule.Family.AssignedLab) !== Number(labId)) {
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

  let form;
  try {
    form = await forms.createOfferForm(auth, parsed.map((slot) => slot.label), async (formId) => {
      const [saved] = await model.scheduleTimeOffer.update({ formId }, {
        where: { id: offer.id, ReservationKey: schedule.id, status: "creating" },
      });
      if (!saved) throw httpError(409, "The creation request expired.");
    });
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
        await previous.update({ status: "replaced", ActiveScheduleId: null, closedAt: new Date(),
          formState: previous.formState === "closed" ? "closed" : "close-pending" }, { transaction });
      }
      if (locked.Status === "Rejected") {
        const result = await reactivateSchedule(locked, labId, transaction);
        if (!result.ok) throw httpError(409, `${result.message} This schedule cannot be reopened.`);
      }
      await model.scheduleTimeOfferSlot.bulkCreate(parsed.map((slot) => ({
        offerId: offer.id, startAt: slot.startAt, endAt: slot.endAt, timeZone, label: slot.label,
      })), { transaction });
      await offer.update({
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
  if (previous) await closeFormSafely(auth, previous);
  return getOffer({ scheduleId: schedule.id, labId });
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
    responderUrl: plain.responderUrl,
    editUrl: plain.editUrl,
    links: plain.links || [],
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
      reactivated: Boolean(plain.reactivated),
      reactivationBlocked: plain.reactivationBlocked,
    } : null,
    notification: plain.respondedAt ? { recipientId: plain.notifyRecipientId, emailState: plain.emailState } : null,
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
    formState: offer.formState === "closed" ? "closed" : "close-pending",
  }, { where: { id: offer.id, status: offer.status, ActiveScheduleId: offer.FK_Schedule } });
  if (!changed) throw httpError(409, "The offer changed. Reopen it before withdrawing.");
  await closeFormSafely(auth, offer);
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

/** Responses routed to this person that they have not opened yet. */
async function badges({ labId, requesterId }) {
  const offers = await model.scheduleTimeOffer.findAll({
    attributes: ["id", "FK_Schedule", "respondedAt", "reactivationBlocked"],
    where: { labId, notifyRecipientId: requesterId, status: "responded", badgeSeenAt: null },
  });
  if (!offers.length) return { count: 0, scheduleIds: [] };
  const open = await model.schedule.findAll({
    attributes: ["id"], where: { id: { [Op.in]: offers.map((offer) => offer.FK_Schedule) }, ...OPEN_SCHEDULE },
  });
  const ids = new Set(open.map((schedule) => schedule.id));
  const scheduleIds = [...new Set(offers.filter((offer) => ids.has(offer.FK_Schedule) || offer.reactivationBlocked).map((offer) => offer.FK_Schedule))];
  return { count: scheduleIds.length, scheduleIds };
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
    preferred: Boolean(offer.preferredText),
    unseen: offer.status === "responded" && !offer.badgeSeenAt && Number(offer.notifyRecipientId) === Number(requesterId),
  }]));
}

// ─── Schedule changes and polling ────────────────────────────────────

async function finish(offer, status, transaction) {
  await offer.update({
    status, ActiveScheduleId: null, closedAt: new Date(),
    formState: offer.formState === "closed" ? "closed" : "close-pending",
  }, { transaction });
}

// Never infer expiry from a clock check alone. Only a complete read started
// after the deadline can settle an unanswered offer.
async function reconcileOffer(offer, schedule, auth) {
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
        await finish(locked, "closed", transaction);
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
    slots, createdAt: offer.createdAt, expiresAt: offer.expiresAt,
  });
  if (!picked && !finalRead) return false;
  let recorded = false;
  await model.sequelize.transaction(async (transaction) => {
    const schedule = await model.schedule.findByPk(offer.FK_Schedule, { transaction, lock: true });
    const locked = await model.scheduleTimeOffer.findByPk(offer.id, { transaction, lock: true });
    if (!locked || locked.status !== "active" || locked.ActiveScheduleId !== offer.FK_Schedule) return;
    if (rules.scheduleState(schedule) === "closed") return finish(locked, "closed", transaction);
    if (!picked) return finish(locked, "expired", transaction);

    const recipient = await resolveRecipient(locked, schedule);
    let reactivation = { ok: false, message: null };
    if (rules.scheduleState(schedule) === "auto-rejected") {
      reactivation = await reactivateSchedule(schedule, locked.labId, transaction);
    }
    await locked.update({
      status: "responded", responseId: picked.responseId, respondedAt: picked.respondedAt,
      selectedSlotId: picked.slotId, preferredText: picked.preferredText,
      reactivated: reactivation.ok, reactivationBlocked: reactivation.ok ? null : reactivation.message,
      notifyRecipientId: recipient?.person.id || null, emailState: recipient ? "pending" : "unassigned",
      formState: locked.formState === "closed" ? "closed" : "close-pending",
      // An offer whose schedule could not be reopened is no longer current.
      ...(reactivation.message ? { ActiveScheduleId: null } : {}),
    }, { transaction });
    recorded = true;
  });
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
      : `<p>The family suggested a different time. Review their message in DRDB.</p>`;
    const notes = [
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
      subject: slot ? "A family chose an appointment time" : "A family suggested a different appointment time",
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

async function pollLab(labId) {
  let auth;
  try {
    auth = getLabOAuth2Client(labId);
  } catch (error) {
    console.warn("[time-offer] No Google connection for lab", labId);
    return;
  }
  const offers = await model.scheduleTimeOffer.findAll({
    where: { labId, [Op.or]: [{ status: "responded", emailState: "unassigned" }, { status: "active" }, { formState: "close-pending" }, { ActiveScheduleId: { [Op.ne]: null } }] },
  });
  for (const offer of offers) {
    try {
      if (CURRENT.includes(offer.status)) {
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
    } catch (error) {
      console.warn("[time-offer] Polling failed for offer", offer.id, error.response?.status || error.message);
    }
  }
  const unsent = await model.scheduleTimeOffer.findAll({
    where: { labId, emailState: { [Op.in]: ["pending", "failed"] }, emailAttempts: { [Op.lt]: MAX_EMAIL_ATTEMPTS }, notifyRecipientId: { [Op.ne]: null } },
  });
  for (const offer of unsent) await sendNotification(offer);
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
  await finish(offer, "closed", transaction);
}

module.exports = {
  checkAvailability,
  createOffer,
  getOffer,
  withdrawOffer,
  markSeen,
  bookingCheck,
  bookingCheckSummary,
  badges,
  summaries,
  onScheduleChanged,
  pollLab,
  pollAll,
  applyBooking,
  reconcileOffer,
};
