const { createHash } = require("crypto");
const model = require("../../models/DRDB");
const { visitSnapshot, stageOf } = require("../../utils/visitPresentation");
const { getGeneralTimezone } = require("../timezoneService");

// Booking ownership and freshness checks shared by email and text messages.
// They never infer ownership from an address, number, subject or thread.

const PURPOSES = ["recruitment", "appointment", "rescheduling", "completion"];

const PURPOSE_BY_TYPE = {
  Introduction: "recruitment",
  Confirmation: "appointment",
  ScheduleUpdate: "appointment",
  Reminder: "appointment",
  Reschedule: "rescheduling",
  cancelledReminder: "rescheduling",
  noShowReminder: "rescheduling",
  ThankYou: "completion",
};
// An offer or follow-up continues whichever outreach is active: a booking attempt that
// needs a new time is rescheduling, anything earlier is recruitment.
const RESCHEDULING_STATUSES = ["Rescheduling", "No Show", "Cancelled", "Rescheduled"];

class ScheduleEmailError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ScheduleEmailError";
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code, message) => { throw new ScheduleEmailError(status, code, message); };

const positiveInt = (value) => (/^[1-9]\d*$/.test(String(value ?? "")) ? Number(value) : null);

/**
 * Resolve the purpose from the email type and saved booking state. Throws for an
 * unknown type, so staff must resolve it rather than the server guessing.
 */
function resolvePurpose(emailType, schedule) {
  if (emailType === "TimeOffer" || emailType === "Follow-up") {
    return RESCHEDULING_STATUSES.includes(schedule?.Status) ? "rescheduling" : "recruitment";
  }
  const purpose = PURPOSE_BY_TYPE[emailType];
  if (!purpose) fail(400, "UNKNOWN_EMAIL_PURPOSE", "This email type cannot be filed under a conversation. Choose an email type before sending.");
  return purpose;
}

const fingerprint = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
const locked = transaction => transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
const bookingRevision = row => fingerprint([row.id, row.FK_Family, row.BookingGeneration, row.Status,
  Boolean(Number(row.Completed)), row.AppointmentTime ? new Date(row.AppointmentTime).toISOString() : null]);

/**
 * Validate the schedule context of one participation email and return the loaded
 * records. Rejects an empty, missing, mixed or unauthorized context.
 */
async function loadContext({ labId, scheduleId, appointmentIds, emailType, transaction, requireSelection = false }) {
  const lab = positiveInt(labId);
  const schedule = positiveInt(scheduleId);
  if (!lab) fail(400, "LAB_REQUIRED", "A valid lab is required.");
  if (!schedule) fail(400, "SCHEDULE_REQUIRED", "This email must belong to one schedule. Reopen the schedule and try again.");
  if (!emailType) fail(400, "EMAIL_TYPE_REQUIRED", "Choose an email type before sending.");

  const row = await model.schedule.findOne({
    where: { id: schedule }, ...locked(transaction),
    attributes: ["id", "FK_Family", "Status", "AppointmentTime", "BookingGeneration", "Completed"],
  });
  if (!row) fail(404, "SCHEDULE_NOT_FOUND", "That schedule no longer exists.");

  const purpose = resolvePurpose(emailType, row);
  const visit = purpose === "appointment";
  const appointments = await model.appointment.findAll({
    where: { FK_Schedule: schedule }, ...locked(transaction),
    attributes: ["id", "FK_Schedule", "FK_Family", "FK_Study", "FK_Child"],
    include: [
      { model: model.study, attributes: ["id", "FK_Lab", "StudyName", "StudyType"], required: true },
      { model: model.child, attributes: ["id", "Name", "FK_Family"], required: false },
      ...(visit ? [{ model: model.personnel, as: "PrimaryExperimenter", attributes: ["id", "ZoomLink"],
        through: { attributes: [] }, required: false }] : []),
    ],
  });
  if (!appointments.length) fail(400, "SCHEDULE_EMPTY", "This schedule has no appointments to email about.");
  if (appointments.some((appointment) => Number(appointment.Study.FK_Lab) !== lab)) {
    fail(403, "FORBIDDEN", "This schedule belongs to another lab.");
  }
  if (appointments.some((appointment) => Number(appointment.FK_Family) !== Number(row.FK_Family) ||
      (appointment.FK_Child != null || appointment.Child) && Number(appointment.Child?.FK_Family) !== Number(row.FK_Family))) {
    fail(400, "FAMILY_MISMATCH", "This schedule mixes appointments from different families.");
  }

  let selected = appointments;
  if (requireSelection || appointmentIds != null) {
    if (!Array.isArray(appointmentIds) || !appointmentIds.length) {
      fail(400, "APPOINTMENTS_REQUIRED", "Select at least one appointment from this schedule.");
    }
    const wanted = [...new Set(appointmentIds.map(positiveInt))];
    const byId = new Map(appointments.map((appointment) => [Number(appointment.id), appointment]));
    if (wanted.some((id) => !id || !byId.has(id))) {
      fail(400, "APPOINTMENT_MISMATCH", "Every selected appointment must belong to this schedule.");
    }
    selected = wanted.map((id) => byId.get(id));
  }

  if (visit && (stageOf(row) !== "confirmed" || !row.AppointmentTime)) {
    fail(409, "VISIT_NOT_CONFIRMED", "This email requires a confirmed, unfinished visit with a saved time. Reopen the schedule.");
  }

  let presentation;
  if (visit) {
    const settings = await model.lab.findByPk(lab, {
      attributes: ["Location", "Timezone", "ZoomLink", "TransportationInstructions"], ...locked(transaction),
    });
    if (!settings) fail(404, "LAB_NOT_FOUND", "Lab not found.");
    presentation = visitSnapshot(selected, settings, settings.Timezone || await getGeneralTimezone(transaction));
  }
  return {
    labId: lab, schedule: row, emailType, purpose, presentation,
    selection: selected.map(row => [row.id, row.FK_Study, row.FK_Child]),
    appointmentIds: selected.map((appointment) => Number(appointment.id)),
  };
}

/**
 * Context for an automated family reminder, or null when the booking changed since the reminder
 * was built: the schedule must still be confirmed, not completed, at the same time and generation.
 */
async function automatedContext({ labId, scheduleId, expectedTime, expectedGeneration, appointmentIds, presentation }) {
  const row = await model.schedule.findOne({
    where: { id: scheduleId }, attributes: ["id", "FK_Family", "Status", "AppointmentTime", "BookingGeneration", "Completed"],
  });
  if (!row || row.Status !== "Confirmed" || Number(row.Completed) === 1 || row.Completed === true) return null;
  if (expectedGeneration == null || row.BookingGeneration !== expectedGeneration) return null;
  if (expectedTime && new Date(row.AppointmentTime).getTime() !== new Date(expectedTime).getTime()) return null;
  return { automated: true, presentation, labId: Number(labId), schedule: row, emailType: "Reminder", purpose: "appointment", appointmentIds };
}

/**
 * Load the booking again under lock and confirm it is still what was prepared: the same
 * owner, lab, appointments, state, time and visit details. Throws when anything changed.
 */
async function reloadContext(context, transaction) {
  const fresh = await loadContext({
    labId: context.labId, scheduleId: context.schedule.id, appointmentIds: context.appointmentIds,
    emailType: context.emailType, transaction,
  });
  const revision = ({ schedule, selection, presentation }, compare) => fingerprint([
    bookingRevision(schedule), compare ? selection : null, presentation || null,
  ]);
  // An automated context carries no selection to compare.
  const compare = Boolean(context.selection);
  if (revision(context, compare) !== revision(fresh, compare)) {
    fail(409, "BOOKING_CHANGED", "The booking changed. Review it again before contacting the family.");
  }
  return fresh;
}

module.exports = {
  PURPOSES, ScheduleEmailError, fail, positiveInt, resolvePurpose, fingerprint, locked, bookingRevision, loadContext, automatedContext, reloadContext,
};
