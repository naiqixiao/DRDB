const { visitSnapshot, stageOf } = require("../utils/visitPresentation");
const { getGeneralTimezone } = require("./timezoneService");
const { Op, UniqueConstraintError } = require("sequelize");
const model = require("../models/DRDB");
const { createHash, randomUUID } = require("crypto");
const { fillOfferMarker, OFFER_MARKER } = require("./timeOfferEmail");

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

const isStaleOffer = (offer, context) =>
  !offer || Number(offer.ActiveScheduleId) !== Number(context.schedule.id) || Number(offer.FK_Schedule) !== Number(context.schedule.id);

const currentKey = (scheduleId, labId, generation, purpose) => `${scheduleId}:${labId}:${generation}:${purpose}`;
const keyFor = (context) => currentKey(context.schedule.id, context.labId, context.schedule.BookingGeneration, context.purpose);

const LEASE_MS = 60 * 60 * 1000;
const busy = () => new ScheduleEmailError(409, "CONVERSATION_BUSY",
  "Delivery is pending verification. Check Sent mail before trying again.");
const stale = () => fail(409, "PREVIEW_STALE", "The booking, recipients, offer or conversation changed. Review an updated preview before sending.");
const fingerprint = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
const locked = transaction => transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
const bookingRevision = row => fingerprint([row.id, row.FK_Family, row.BookingGeneration, row.Status,
  Boolean(Number(row.Completed)), row.AppointmentTime ? new Date(row.AppointmentTime).toISOString() : null]);

async function readOffer(labId, id, transaction) {
  if (!id) return null;
  return model.scheduleTimeOffer.findOne({
    where: { id: Number(id), labId },
    include: [{ model: model.scheduleTimeOfferSlot, as: "Slots", attributes: ["startAt"] }],
    ...locked(transaction),
  });
}

function offerRevision(offer) {
  return offer && fingerprint([offer.id, offer.FK_Schedule, offer.ActiveScheduleId, offer.status, offer.formState,
    offer.expiresAt, offer.timeZone, offer.links, offer.prefillEntry, offer.durationMinutes,
    offer.Slots?.map(slot => +new Date(slot.startAt)).sort()]);
}

function describe({ context, to, cc, bcc, subject, restart, offerId }, current, pending, offer) {
  const recipients = normalizeRecipients(to, cc, bcc);
  const sameAudience = current && current.recipients === recipients && !restart;
  const blocked = sameAudience && current.state === "anchor-pending";
  const continuation = sameAudience && current.state === "open" && !current.flag && current.gmailThreadId && current.rootReference;
  const mode = pending ? "busy" : blocked ? "anchor-pending" : continuation ? "continue" : "new";
  const booking = bookingRevision(context.schedule);
  // Bind the draft to saved presentation inputs, never to clock-relative wording.
  const selectionRevision = fingerprint([context.selection || [], context.presentation]);
  return {
    purpose: context.purpose, mode, locked: mode === "continue", booking, selectionRevision,
    subject: mode === "continue" ? current.subject : subject || "",
    sequence: current?.sequence ?? null, conversationId: current?.id ?? null, flag: current?.flag ?? null,
    appointmentTime: context.schedule.AppointmentTime, status: context.schedule.Status,
    completed: Boolean(Number(context.schedule.Completed)),
    token: fingerprint([booking, context.labId, context.emailType, context.purpose, context.appointmentIds, selectionRevision,
      normalizeRecipients(to), normalizeRecipients(cc), normalizeRecipients(bcc), mode,
      current?.id, current?.state, current?.flag, current?.account, current?.rootReference, current?.gmailThreadId,
      pending?.id, pending?.pendingReference, offerId || 0, offerRevision(offer), Boolean(restart)]),
  };
}

async function describeConversation(options) {
  const key = keyFor(options.context);
  const [current, pending, offer] = await Promise.all([
    model.scheduleEmailThread.findOne({ where: { currentKey: key } }),
    model.scheduleEmailThread.findOne({ where: { pendingKey: key } }),
    options.offer === undefined ? readOffer(options.context.labId, options.offerId) : options.offer,
  ]);
  return describe(options, current, pending, offer);
}

async function assertFresh({ token, ...options }) {
  if (!token) fail(409, "PREVIEW_REQUIRED", "Preview the email before sending it.");
  const info = await describeConversation(options);
  // The reservation step resolves pending deliveries before checking the revision again.
  if (info.token !== token && info.mode !== "busy") {
    // A retry of a completed operation may still carry the pre-acceptance token.
    if (options.operationId) {
      const prior = await model.scheduleEmailMessage.findOne({
        where: { operationKey: deliveryKey(options), state: "sent" },
      });
      if (prior) return accepted(prior);
    }
    stale();
  }
}

async function storedReference(gmail, data, send) {
  if (send?.sentReference) return send.sentReference;
  if (!gmail || !data.id) return null;
  try {
    return await require("./familyEmailTracking").storedMessageId(gmail, data.id) || null;
  } catch {
    return null;
  }
}

const clearLease = { pendingKey: null, pendingReference: null, leaseUntil: null };
const accepted = message => ({ alreadySent: { id: message.messageId, threadId: message.gmailThreadId } });

// Serialize only the database changes. Gmail reads, including recovery, happen outside this lock.
async function withSchedule(id, work) {
  return model.sequelize.transaction(async transaction => {
    const schedule = await model.schedule.findOne({ where: { id }, ...locked(transaction) });
    if (!schedule) stale();
    return work(transaction, schedule);
  });
}

async function finishDelivery(thread, message, data, gmail, send) {
  const root = thread.state === "pending";
  const stored = root ? await storedReference(gmail, data, send) : null;
  return withSchedule(thread.FK_Schedule, async transaction => {
    const row = await model.scheduleEmailThread.findOne({
      where: { id: thread.id, pendingReference: message.reference }, ...locked(transaction),
    });
    if (!row) return null; // Another recovery already finalized the exact reservation.
    // Reload inside each transaction. Sequelize instances retain local mutations
    // after a rollback, so reusing one could skip the second UPDATE.
    const delivery = await model.scheduleEmailMessage.findOne({
      where: { id: message.id, threadRowId: row.id, reference: message.reference }, ...locked(transaction),
    });
    if (!delivery) throw busy();
    const changes = { ...clearLease };
    if (root) {
      const current = await model.scheduleEmailThread.findOne({ where: { currentKey: row.pendingKey }, ...locked(transaction) });
      if (current) await current.update({ currentKey: null }, { transaction });
      Object.assign(changes, {
        state: stored ? "open" : "anchor-pending", currentKey: row.pendingKey,
        gmailThreadId: data.threadId, rootMessageId: data.id, rootReference: stored,
      });
    } else if (data.threadId !== row.gmailThreadId) {
      changes.flag = "thread-mismatch";
    }
    await delivery.update({
      state: "sent", sentAt: data.internalDate ? new Date(Number(data.internalDate)) : message.createdAt || new Date(),
      gmailThreadId: data.threadId, messageId: data.id, familyEmailSendId: send?.id ?? message.familyEmailSendId,
    }, { transaction });
    await row.update(changes, { transaction });
    return delivery;
  });
}

async function releaseDelivery(thread, message) {
  await withSchedule(thread.FK_Schedule, async transaction => {
    const row = await model.scheduleEmailThread.findOne({
      where: { id: thread.id, pendingReference: message.reference }, ...locked(transaction),
    });
    if (!row) return;
    if (row.state === "pending") await row.destroy({ transaction }); // cascades to the unsent message
    else {
      await message.update({ state: "failed", operationKey: null }, { transaction });
      await row.update(clearLease, { transaction });
    }
  });
}

async function recoverDelivery(key, operationKey, account, gmail) {
  const thread = await model.scheduleEmailThread.findOne({ where: { pendingKey: key } });
  if (!thread) return null;
  if (thread.account !== account || !gmail || new Date(thread.leaseUntil) > new Date()) throw busy();
  const message = await model.scheduleEmailMessage.findOne({
    where: { threadRowId: thread.id, reference: thread.pendingReference, account },
  });
  if (!message) throw busy();
  const tracked = message.familyEmailSendId && await model.familyEmailSend.findOne({
    where: { id: message.familyEmailSendId, account, reference: message.reference },
  });
  if (tracked?.state === "failed") {
    await releaseDelivery(thread, message);
    if (operationKey) stale();
    return null;
  }
  const tracker = require("./familyEmailTracking");
  let found;
  try {
    found = tracked?.messageId ? { id: tracked.messageId, threadId: tracked.threadId }
      : await tracker.findInSent(gmail, message);
  } catch { throw busy(); }
  // An empty or partial search never proves that Gmail rejected the operation.
  if (!found?.id || !found.threadId) throw busy();
  if (tracked?.state === "pending") await tracker.accept(tracked, found, gmail);
  await finishDelivery(thread, message, found, gmail, tracked);
  if (operationKey && message.operationKey !== operationKey) stale();
  return { alreadySent: found };
}

async function repairAnchor(key, account, gmail) {
  const thread = await model.scheduleEmailThread.findOne({ where: { currentKey: key } });
  if (thread?.state !== "anchor-pending" || thread.account !== account) return;
  const stored = await storedReference(gmail, { id: thread.rootMessageId });
  if (!stored) throw busy();
  await model.scheduleEmailThread.update({ rootReference: stored, state: "open" },
    { where: { id: thread.id, currentKey: key, state: "anchor-pending", account } });
}

// Only inspect unresolved rows. The mailbox check also protects a lab that has
// reconnected a different Google account. This worker never initiates a send.
async function reconcileDeliveries() {
  const threads = await model.scheduleEmailThread.findAll({
    where: { [Op.or]: [
      { pendingKey: { [Op.ne]: null }, leaseUntil: { [Op.lte]: new Date() } },
      { state: "anchor-pending", currentKey: { [Op.ne]: null } },
    ] },
  });
  const tracker = require("./familyEmailTracking");
  const mailboxes = new Map();
  for (const thread of threads) {
    try {
      if (!mailboxes.has(thread.labId)) {
        const gmail = tracker.gmailFor(thread.labId);
        mailboxes.set(thread.labId, { gmail, account: await tracker.mailboxAddress(gmail) });
      }
      const { gmail, account } = mailboxes.get(thread.labId);
      if (thread.account !== account) continue;
      if (thread.pendingKey) await recoverDelivery(thread.pendingKey, null, account, gmail);
      else await repairAnchor(thread.currentKey, account, gmail);
    } catch (error) {
      console.warn("Schedule email still awaiting verification", thread.id, error.code || error.name);
    }
  }
}

function deliveryKey({ context, actorId, operationId, token, to, cc, bcc, subject, offerId, body, restart }) {
  const key = keyFor(context);
  if (context.automated) return "reminder:" + key;
  return "manual:" + fingerprint([key, actorId, operationId || token || randomUUID(),
    context.emailType, context.appointmentIds, normalizeRecipients(to), normalizeRecipients(cc),
    normalizeRecipients(bcc), subject, offerId, body, Boolean(restart)]);
}

function conversationFor(options) {
  const { context, to, cc, bcc, subject, restart, actorId, adoptSubject, token, offerId } = options;
  const recipients = normalizeRecipients(to, cc, bcc);
  const key = keyFor(context);
  const operationKey = deliveryKey(options);
  let reservation;

  async function begin({ account, gmail }) {
    const recovered = await recoverDelivery(key, operationKey, account, gmail);
    if (recovered) return recovered;
    if (!restart) await repairAnchor(key, account, gmail);
    const reference = "<" + randomUUID() + "@" + account.split("@").pop() + ">";
    try {
      return await withSchedule(context.schedule.id, async (transaction, schedule) => {
        const pending = await model.scheduleEmailThread.findOne({ where: { pendingKey: key }, ...locked(transaction) });
        if (pending) throw busy();
        const prior = await model.scheduleEmailMessage.findOne({ where: { operationKey }, transaction });
        if (prior?.state === "sent") return accepted(prior);
        if (prior) throw busy();
        const current = await model.scheduleEmailThread.findOne({ where: { currentKey: key }, ...locked(transaction) });
        let info;
        if (token || context.automated) {
          if (bookingRevision(schedule) !== bookingRevision(context.schedule)) stale();
          const fresh = await loadContext({ labId: context.labId, scheduleId: schedule.id,
            appointmentIds: context.appointmentIds, emailType: context.emailType, transaction });
          if (context.automated && context.presentation && fingerprint(context.presentation) !== fingerprint(fresh.presentation)) stale();
          const offer = await readOffer(context.labId, offerId, transaction);
          info = describe({ ...options, context: fresh }, current, null, offer);
          if (token && info.token !== token) stale();
          if (offerId && (isStaleOffer(offer, fresh) || !fillOfferMarker(OFFER_MARKER, offer))) stale();
          if (info.mode === "continue" && current.account !== account && token) {
            fail(409, "MAILBOX_CHANGED", "The sending account changed. Start a new conversation and preview it again.");
          }
        }
        info ||= describe(options, current, null, null);
        const continuing = info.mode === "continue" && current.account === account;
        if (continuing && !adoptSubject && subject !== current.subject) {
          fail(409, "SUBJECT_LOCKED", "Start a new conversation to change the subject.");
        }
        const lease = { pendingKey: key, pendingReference: reference, leaseUntil: new Date(Date.now() + LEASE_MS) };
        let thread = current;
        if (continuing) {
          await thread.update(lease, { transaction });
        } else {
          if (!subject || subject.length > 255) fail(400, "INVALID_SUBJECT", "Enter a subject of up to 255 characters.");
          const sequence = (await model.scheduleEmailThread.max("sequence", { where: { FK_Schedule: context.schedule.id }, transaction }) || 0) + 1;
          thread = await model.scheduleEmailThread.create({
            FK_Schedule: context.schedule.id, labId: context.labId, purpose: context.purpose,
            bookingGeneration: context.schedule.BookingGeneration, sequence, account, recipients,
            subject, state: "pending", ...lease, currentKey: null,
          }, { transaction });
        }
        const message = await model.scheduleEmailMessage.create({
          FK_Schedule: thread.FK_Schedule, threadRowId: thread.id, labId: context.labId, account,
          emailType: context.emailType, direction: "out", state: "pending", operationKey, reference,
          subject: thread.subject, actorId: actorId || null,
        }, { transaction });
        reservation = { thread, message };
        return {
          reference, subject: thread.subject,
          ...(continuing ? { reply: { messageId: thread.rootReference, references: [thread.rootReference], threadId: thread.gmailThreadId } } : {}),
        };
      });
    } catch (error) {
      throw error instanceof UniqueConstraintError ? busy() : error;
    }
  }

  async function accept({ data, gmail, send }) {
    if (!reservation) return null;
    const { thread, message } = reservation;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await finishDelivery(thread, message, data, gmail, send); }
      catch (error) {
        if (attempt) console.warn("Schedule delivery pending reconciliation", message.id, error.name);
      }
    }
    return null;
  }

  return {
    begin, accept,
    linkTracking: send => reservation.message.update({ familyEmailSendId: send.id }),
    uncertain: () => reservation.message.update({ state: "uncertain" }),
    release: async () => { if (reservation) await releaseDelivery(reservation.thread, reservation.message); },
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
 * A staff reply belongs to the conversation of the message it answers, even when a newer
 * conversation exists. It never changes which conversation is current.
 */
async function recordReply({ originalSendId, labId, scheduleId, account, threadId, result, subject, actorId, familyEmailSendId }) {
  try {
    const scope = { FK_Schedule: scheduleId, labId, account };
    let exact;
    if (originalSendId) {
      exact = await model.scheduleEmailMessage.findOne({ where: { ...scope, familyEmailSendId: originalSendId } });
      if (!exact) {
        const send = await model.familyEmailSend.findOne({ where: { id: originalSendId, scheduleId, labId, account } });
        if (send?.messageId) exact = await model.scheduleEmailMessage.findOne({ where: { ...scope, messageId: send.messageId } });
      }
    }
    let threadRowId = exact?.threadRowId;
    if (!threadRowId) {
      const where = { ...scope, gmailThreadId: threadId };
      const messages = await model.scheduleEmailMessage.findAll({ where, attributes: ["threadRowId"] });
      const threads = await model.scheduleEmailThread.findAll({ where, attributes: ["id"] });
      const ids = new Set([...messages.map(row => row.threadRowId), ...threads.map(row => row.id)]);
      if (ids.size !== 1) return null;
      [threadRowId] = ids;
    }
    return await model.scheduleEmailMessage.create({
      FK_Schedule: scheduleId, threadRowId, labId, account, emailType: "StaffReply",
      direction: "out", state: "sent", sentAt: new Date(), subject: subject ?? null,
      gmailThreadId: result.threadId || threadId, messageId: result.id || null,
      familyEmailSendId: familyEmailSendId || null, actorId: actorId || null,
    });
  } catch (error) {
    console.warn("Could not record staff reply history", scheduleId, error.name);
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
    id: thread.id, flag: thread.flag ?? null, state: thread.state, purpose: thread.purpose, sequence: thread.sequence, subject: thread.subject,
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
  reconcileDeliveries, loadContext, readOffer, isStaleOffer, describeConversation, assertFresh, conversationFor, automatedContext, recordReply, timeline,
};
