const { UniqueConstraintError } = require("sequelize");
const model = require("../models/DRDB");

// Every outgoing participation email belongs to exactly one Schedule. This service
// validates that ownership before anything is rendered or sent, and records the
// accepted message in the schedule's conversation history. It never infers ownership
// from a family address, subject or Gmail thread ID.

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

/** Same rule as the other send routes: the requester's own lab, or an Admin. */
async function authorizeRequester(userData, labId) {
  const requester = userData?.id && await model.personnel.findOne({ where: { id: userData.id } });
  if (!requester || requester.Retired || requester.Active === false || requester.Active === 0 ||
      (requester.Role !== "Admin" && Number(requester.FK_Lab) !== Number(labId))) {
    fail(403, "FORBIDDEN", "You can only send emails for your own lab.");
  }
  return requester;
}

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

const normalizeRecipients = (...values) => [...new Set(
  values.filter(Boolean).join(",").split(",")
    .map((entry) => (entry.match(/<([^<>]+)>\s*$/)?.[1] || entry).trim().toLowerCase())
    .filter(Boolean)
)].sort().join(",");

/**
 * Validate the schedule context of one participation email and return the loaded
 * records. Rejects an empty, missing, mixed or unauthorized context.
 */
async function loadContext({ labId, scheduleId, appointmentIds, emailType, requireSelection = false }) {
  const lab = positiveInt(labId);
  const schedule = positiveInt(scheduleId);
  if (!lab) fail(400, "LAB_REQUIRED", "A valid lab is required.");
  if (!schedule) fail(400, "SCHEDULE_REQUIRED", "This email must belong to one schedule. Reopen the schedule and try again.");
  if (!emailType) fail(400, "EMAIL_TYPE_REQUIRED", "Choose an email type before sending.");

  const row = await model.schedule.findOne({
    where: { id: schedule },
    attributes: ["id", "FK_Family", "Status", "AppointmentTime", "BookingGeneration", "Completed"],
  });
  if (!row) fail(404, "SCHEDULE_NOT_FOUND", "That schedule no longer exists.");

  const appointments = await model.appointment.findAll({
    where: { FK_Schedule: schedule },
    attributes: ["id", "FK_Schedule", "FK_Family", "FK_Study"],
    include: [{ model: model.study, attributes: ["id", "FK_Lab"], required: true }],
  });
  if (!appointments.length) fail(400, "SCHEDULE_EMPTY", "This schedule has no appointments to email about.");
  if (appointments.some((appointment) => Number(appointment.Study.FK_Lab) !== lab)) {
    fail(403, "FORBIDDEN", "This schedule belongs to another lab.");
  }
  if (appointments.some((appointment) => Number(appointment.FK_Family) !== Number(row.FK_Family))) {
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

  return {
    labId: lab, schedule: row, emailType, purpose: resolvePurpose(emailType, row),
    appointmentIds: selected.map((appointment) => Number(appointment.id)),
  };
}

const isStaleOffer = (offer, context) =>
  !offer || Number(offer.ActiveScheduleId) !== Number(context.schedule.id) || Number(offer.FK_Schedule) !== Number(context.schedule.id);

const currentKey = (scheduleId, labId, generation, purpose) => `${scheduleId}:${labId}:${generation}:${purpose}`;

async function findOrCreateCurrentThread({ context, account, recipients, subject, transaction }) {
  const { schedule, labId, purpose } = context;
  const key = currentKey(schedule.id, labId, schedule.BookingGeneration, purpose);
  const current = await model.scheduleEmailThread.findOne({ where: { currentKey: key }, transaction, lock: transaction?.LOCK?.UPDATE });
  // A different mailbox or recipient set starts a fresh conversation. An older
  // conversation is never revived because an address changed back.
  if (current && (!current.account || current.account === account) && current.recipients === recipients) return current;
  if (current) await current.update({ currentKey: null }, { transaction });
  const sequence = (await model.scheduleEmailThread.max("sequence", { where: { FK_Schedule: schedule.id }, transaction }) || 0) + 1;
  return model.scheduleEmailThread.create({
    FK_Schedule: schedule.id, labId, purpose, bookingGeneration: schedule.BookingGeneration, sequence,
    account, recipients, subject: String(subject || "").slice(0, 255), currentKey: key,
  }, { transaction });
}

/**
 * Record a message Gmail has accepted in the schedule's history. Never throws to
 * the caller as a send failure: delivery already happened.
 */
async function recordOutbound({ context, account, to, cc, bcc, subject, result, actorId, familyEmailSendId }) {
  const recipients = normalizeRecipients(to, cc, bcc);
  // Record the booking that was validated for this send, even if it has since changed.
  const attempt = () => model.sequelize.transaction(async (transaction) => {
    const thread = await findOrCreateCurrentThread({ context, account, recipients, subject, transaction });
    if (!thread.gmailThreadId) {
      await thread.update({
        gmailThreadId: result.threadId || null, rootMessageId: result.id || null, subject: String(subject || "").slice(0, 255),
        account: account || thread.account,
      }, { transaction });
    }
    return model.scheduleEmailMessage.create({
      FK_Schedule: thread.FK_Schedule, threadRowId: thread.id, labId: context.labId, account,
      emailType: context.emailType, direction: "out", state: "sent", sentAt: new Date(),
      subject: subject ?? null, gmailThreadId: result.threadId || null,
      messageId: result.id || null, familyEmailSendId: familyEmailSendId || null, actorId: actorId || null,
    }, { transaction });
  });

  try {
    return await attempt();
  } catch (error) {
    // Two first sends can race for the same current conversation; the loser retries once and joins it.
    if (error instanceof UniqueConstraintError) {
      try { return await attempt(); } catch (retryError) { error = retryError; }
    }
    console.warn("Could not record schedule email history", context.schedule.id, error.name);
    return null;
  }
}

/** The schedule's conversations, oldest first, each with its messages. */
async function timeline({ labId, scheduleId, userData }) {
  await authorizeRequester(userData, labId);
  const schedule = positiveInt(scheduleId);
  if (!schedule) fail(400, "SCHEDULE_REQUIRED", "A schedule is required.");
  const appointments = await model.appointment.findAll({
    where: { FK_Schedule: schedule }, attributes: ["id"],
    include: [{ model: model.study, attributes: ["FK_Lab"], required: true }],
  });
  if (!appointments.length) fail(404, "SCHEDULE_NOT_FOUND", "That schedule no longer exists.");
  if (appointments.some((appointment) => Number(appointment.Study.FK_Lab) !== Number(labId))) {
    fail(403, "FORBIDDEN", "This schedule belongs to another lab.");
  }

  const threads = await model.scheduleEmailThread.findAll({
    where: { FK_Schedule: schedule, labId },
    include: [{ model: model.scheduleEmailMessage, as: "Messages", required: false }],
    order: [["sequence", "ASC"], [{ model: model.scheduleEmailMessage, as: "Messages" }, "sentAt", "ASC"]],
  });
  const conversations = threads.map((thread) => ({
    id: thread.id, purpose: thread.purpose, sequence: thread.sequence, subject: thread.subject,
    bookingGeneration: thread.bookingGeneration, current: Boolean(thread.currentKey),
    messages: (thread.Messages || []).map((message) => ({
      subject: message.subject ?? thread.subject, gmailThreadId: message.gmailThreadId ?? null,
      id: message.id, type: message.emailType, direction: message.direction, state: message.state, sentAt: message.sentAt,
    })),
  }));
  const messages = conversations.flatMap((conversation) => conversation.messages.map((message) => ({
    ...message, conversationId: conversation.id, purpose: conversation.purpose,
  }))).sort((a, b) => new Date(a.sentAt || 0) - new Date(b.sentAt || 0));
  return { scheduleId: schedule, conversations, messages };
}

module.exports = {
  PURPOSES, ScheduleEmailError, authorizeRequester, resolvePurpose, normalizeRecipients,
  loadContext, isStaleOffer, recordOutbound, timeline,
};
