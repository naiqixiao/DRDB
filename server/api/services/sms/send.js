const { randomBytes } = require("crypto");
const { Op } = require("sequelize");
const moment = require("moment-timezone");
const model = require("../../models/DRDB");
const client = require("./twilioClient");
const config = require("./config");
const { normalizeCanadianPhone, maskPhone } = require("./phone");
const { renderTemplate, toPlainText, countSegments, lengthLevel, DEFAULT_TEMPLATES } = require("./templates");
const { inTransaction } = require("./suppression");
const { recordStatus } = require("./delivery");
const policy = require("../communication/contactPolicy");
const { loadContext, fingerprint, bookingRevision, positiveInt } = require("../communication/bookingContext");
const { formatDateInTimezone } = require("../../utils/dateTime");

// Texts go to a family, never to a number given by the caller, so nothing here can
// text staff. The order is always: check, reserve, check again, mark dispatched, call
// Twilio. An unclear answer is never retried; reconcile.js or staff settle it.

// Invitations, follow-ups, thank-you notes and offers wait for a later phase of the plan.
const BOOKING_TYPES = ["Confirmation", "ScheduleUpdate", "Reminder", "Reschedule", "cancelledReminder", "noShowReminder"];
const UNSETTLED = ["pending", "dispatching", "uncertain"];
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const OPT_OUT = /reply[-\s]+stop\b/i;

const fail = (status, code, message, extra) => { throw Object.assign(new Error(message), { status, code }, extra); };
const refuse = (reasons) => fail(409, "SMS_NOT_ALLOWED", reasons.map(code => policy.REASONS[code] || code).join(" "), { reasons });

async function wordingFor(labId, type, transaction) {
  const saved = await model.smsTemplate.findOne({ where: { labId, type }, transaction });
  return saved ? { body: saved.body, version: saved.version } : { body: DEFAULT_TEMPLATES[type], version: 0 };
}

/** The number has never been told who is texting and how to stop. */
const isFirstMessage = async (senderId, phone, transaction) => !(await model.smsMessage.count({
  where: { senderId, toNumber: phone, direction: "out", type: { [Op.ne]: "Test" }, state: ["accepted", "sent", "delivered"] }, transaction,
}));

function finish(text, { lab, first }) {
  let body = toPlainText(text);
  if (first && !body.toLowerCase().includes(lab.toLowerCase())) body = `${lab}: ${body}`;
  if (first && !OPT_OUT.test(body)) body += " Reply STOP to opt out.";
  return body;
}

function measure(body) {
  const { segments, encoding } = countSegments(body);
  return { segments, encoding, level: lengthLevel(segments) };
}

function placeOf(presentation, sender) {
  // Online and mixed visits carry their details by email.
  const online = presentation?.appointments.some(({ studyType }) => studyType === "Online");
  return online || !sender.visitLocation ? "" : `Where: ${sender.visitLocation}.`;
}

function contentWarnings(body, presentation) {
  const has = (name) => {
    const text = String(name || "").trim();
    return text.length > 2 && body.toLowerCase().includes(text.toLowerCase());
  };
  const visits = presentation?.appointments || [];
  return [
    ...(visits.some(({ childName }) => has(String(childName || "").split(/\s+/)[0])) ? ["The text names a child."] : []),
    ...(visits.some(({ studyName }) => has(studyName)) ? ["The text names the study, which can reveal private information."] : []),
  ];
}

/** Build one booking text and everything that decides whether it may be sent. Changes nothing. */
async function prepare({ labId, scheduleId, appointmentIds, type, body, transaction, now = new Date() }) {
  if (!BOOKING_TYPES.includes(type)) fail(400, "TYPE_NOT_AVAILABLE", "This kind of message can only be sent by email.");
  const context = await loadContext({ labId, scheduleId, appointmentIds, emailType: type, requireSelection: true, transaction });
  const purpose = policy.smsPurpose(type, context.schedule);
  const { eligible, reasons, phone, facts } = await policy.checkSms({ familyId: context.schedule.FK_Family, labId, purpose, now, transaction });
  const { sender, timeZone } = facts;
  if (!sender?.displayName) return { context, purpose, eligible: false, reasons, phone, sender };

  const first = phone ? await isFirstMessage(sender.id, phone, transaction) : true;
  const template = await wordingFor(context.labId, type, transaction);
  const time = context.schedule.AppointmentTime;
  const when = time ? formatDateInTimezone(time, "ddd, MMM D [at] h:mm A", timeZone) : undefined;
  let text;
  if (body == null) {
    text = renderTemplate(type, {
      lab: sender.displayName, where: placeOf(context.presentation, sender),
      when,
    }, { body: template.body });
  } else {
    if (typeof body !== "string" || !toPlainText(body)) fail(400, "TEXT_REQUIRED", "Write the text first.");
    if (/\{[A-Za-z]+\}/.test(body)) fail(400, "PLACEHOLDER_LEFT", "Replace the words in { } before sending.");
    text = body;
  }
  const message = finish(text, { lab: sender.displayName, first });
  const tomorrow = moment.tz(now, timeZone).add(1, "day").format("YYYY-MM-DD");
  if (/\btomorrow\b/i.test(message) && time && moment.tz(time, timeZone).format("YYYY-MM-DD") !== tomorrow) {
    fail(409, "NOT_TOMORROW", "The text says the visit is tomorrow, but it is not. Change the wording or choose another type.");
  }
  return {
    context, purpose, eligible, reasons, phone, sender, first, body: message, ...measure(message),
    warnings: [
      ...contentWarnings(message, context.presentation),
      // An edited text keeps its old time when the visit moves.
      ...(context.purpose === "appointment" && !message.includes(when) ? [`The text does not show the saved visit time: ${when}.`] : []),
    ],
    // Everything the reviewer saw. Any change makes the preview stale.
    token: fingerprint([bookingRevision(context.schedule), context.labId, type, context.selection, context.presentation, sender.id, sender.phoneNumber, sender.messagingServiceSid, sender.displayName, sender.visitLocation, template.version, phone, message, first]),
  };
}

const publicPreview = ({ body = null, segments = 0, encoding = null, level = null, warnings = [], token = null, phone, reasons, eligible }) => ({
  body, segments, encoding, level, warnings, token, eligible,
  to: phone ? maskPhone(phone) : null, reasons: reasons.map(code => ({ code, message: policy.REASONS[code] })),
});

async function preview(options) {
  return publicPreview(await prepare(options));
}

const publicResult = message => ({ id: message.id, state: message.state, errorCode: message.errorCode, segments: message.segments, conversationId: message.conversationId });

async function checkLimits(labId, segments, now, transaction) {
  const where = { labId, direction: "out", createdAt: { [Op.gt]: new Date(+now - 24 * 60 * 60 * 1000) } };
  const [count, used] = [await model.smsMessage.count({ where, transaction }), Number(await model.smsMessage.sum("segments", { where, transaction })) || 0];
  if (count + 1 > config.dailyMessages() || used + segments > config.dailySegments()) {
    fail(429, "DAILY_LIMIT", "This lab has reached its daily limit for texts.");
  }
}

/** One conversation per lab number and family number. */
async function conversationFor({ sender, phone, familyId, scheduleId, transaction }) {
  const where = { senderId: sender.id, phone, familyId };
  const current = await model.smsConversation.findOne({ where, order: [["id", "DESC"]], transaction, lock: transaction.LOCK.UPDATE });
  if (!current) return model.smsConversation.create({ ...where, labId: sender.labId, scheduleId, status: "waiting" }, { transaction });
  if (scheduleId && Number(current.scheduleId) !== Number(scheduleId)) await current.update({ scheduleId }, { transaction });
  return current;
}

const newReference = () => randomBytes(16).toString("hex");
function keyFor(labId, actorId, requestId, kind = "manual") {
  if (!/^[A-Za-z0-9-]{16,64}$/.test(requestId || "")) fail(400, "REQUEST_ID_REQUIRED", "A request ID is required.");
  return `${kind}:${labId}:${actorId}:${requestId}`;
}

/**
 * Lock the lab's sender first everywhere, so reservations and opt-outs take turns. The lock is
 * released before Twilio is called: a STOP in that instant cannot recall the text, but Twilio
 * applies its own block first and later texts are refused here.
 */
const lockSender = (labId, transaction) => model.smsSender.findOne({ where: { labId }, transaction, lock: transaction.LOCK.UPDATE });

/**
 * Hand a reserved text to Twilio. `recheck` runs under lock and throws if the text
 * may no longer be sent. Only a row still pending is dispatched, and only once.
 */
async function dispatch({ id, labId }, recheck) {
  let claimed;
  try {
    claimed = await inTransaction(null, async (transaction) => {
      const sender = await lockSender(labId, transaction);
      const message = await model.smsMessage.findOne({ where: { id, state: "pending" }, transaction, lock: transaction.LOCK.UPDATE });
      if (!message) return null;
      if (!sender || sender.id !== message.senderId || sender.phoneNumber !== message.fromNumber) {
        fail(409, "SENDER_CHANGED", "The lab number changed. Review the text again.");
      }
      await recheck(transaction, message);
      await message.update({ state: "dispatching", dispatchedAt: new Date() }, { transaction });
      return { message, sender };
    });
  } catch (error) {
    // Nothing was handed to Twilio, so this is safe to close.
    await model.smsMessage.update({ state: "failed", errorCode: "NOT_SENT", completedAt: new Date() }, { where: { id, state: "pending" } });
    throw error;
  }
  if (!claimed) return model.smsMessage.findByPk(id);

  const { message, sender } = claimed;
  try {
    const sent = await client.sendMessage({
      from: message.fromNumber, to: message.toNumber, body: message.body, reference: message.reference,
      messagingServiceSid: sender.messagingServiceSid, statusCallback: config.statusCallback(message.reference),
    });
    await recordStatus({ reference: message.reference, sid: sent.sid, status: sent.status || "accepted", errorCode: sent.errorCode });
  } catch (error) {
    if (error.definitive || String(error.code) === "21610") {
      await recordStatus({ reference: message.reference, status: "failed", errorCode: error.code });
    } else {
      // Twilio may have accepted it. Never resend.
      await model.smsMessage.update({ state: "uncertain" }, { where: { id, state: "dispatching" } });
    }
  }
  return model.smsMessage.findByPk(id);
}

async function send({ labId, actorId, scheduleId, appointmentIds, type, body, token, requestId, now }) {
  const operationKey = keyFor(labId, actorId, requestId);
  const prior = await model.smsMessage.findOne({ where: { operationKey } });
  if (prior) return publicResult(prior);
  if (!token) fail(409, "PREVIEW_REQUIRED", "Preview the text before sending it.");

  const reserved = await inTransaction(null, async (transaction) => {
    await lockSender(labId, transaction);
    const again = await model.smsMessage.findOne({ where: { operationKey }, transaction });
    if (again) return { existing: again };
    const ready = await prepare({ labId, scheduleId, appointmentIds, type, body, transaction, now });
    if (ready.reasons.length) refuse(ready.reasons);
    if (!ready.token) fail(409, "LAB_NAME_MISSING", "Set how texts name this lab first.");
    if (ready.token !== token) fail(409, "PREVIEW_STALE", "Something changed. Review the updated text before sending.");
    if (ready.level === "refuse") fail(400, "TEXT_TOO_LONG", "This text is too long. Shorten it or send an email.");
    const busy = await model.smsMessage.count({ where: { scheduleId: ready.context.schedule.id, direction: "out", state: UNSETTLED }, transaction });
    if (busy) fail(409, "TEXT_UNSETTLED", "It is not yet known whether an earlier text for this visit was sent. Check it before sending another.");
    await checkLimits(ready.context.labId, ready.segments, now ?? new Date(), transaction);
    const familyId = ready.context.schedule.FK_Family;
    const conversation = await conversationFor({ sender: ready.sender, phone: ready.phone, familyId, scheduleId: ready.context.schedule.id, transaction });
    const message = await model.smsMessage.create({
      senderId: ready.sender.id, labId: ready.context.labId, conversationId: conversation.id, familyId, scheduleId: ready.context.schedule.id,
      appointmentIds: JSON.stringify(ready.context.appointmentIds), bookingGeneration: ready.context.schedule.BookingGeneration,
      direction: "out", type, body: ready.body, fromNumber: ready.sender.phoneNumber, toNumber: ready.phone,
      state: "pending", segments: ready.segments, actorId, reference: newReference(), operationKey,
    }, { transaction });
    return { message, ready };
  });
  if (reserved.existing) return publicResult(reserved.existing);

  const { message, ready } = reserved;
  const done = await dispatch(message, async (transaction, row) => {
    const fresh = await prepare({ labId, scheduleId, appointmentIds, type, body, transaction, now });
    if (fresh.reasons.length) refuse(fresh.reasons);
    if (fresh.token !== ready.token || fresh.context.schedule.FK_Family !== row.familyId || fresh.phone !== row.toNumber) {
      fail(409, "PREVIEW_STALE", "Something changed. Review the updated text before sending.");
    }
  });
  if (["accepted", "sent", "delivered"].includes(done.state)) {
    await model.smsConversation.update({ lastOutboundAt: new Date() }, { where: { id: message.conversationId } });
  }
  return publicResult(done);
}

/** A staff answer to a parent's text. It goes to the number the parent wrote from, if that is still the family's text number. */
async function reply({ labId, actorId, conversationId, body, requestId, outsideHours = false, now }) {
  const operationKey = keyFor(labId, actorId, requestId);
  const prior = await model.smsMessage.findOne({ where: { operationKey } });
  if (prior) return publicResult(prior);
  if (typeof body !== "string" || !toPlainText(body)) fail(400, "TEXT_REQUIRED", "Write the text first.");

  const check = async (transaction) => {
    const conversation = await model.smsConversation.findOne({ where: { id: positiveInt(conversationId), labId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!conversation) fail(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    if (!conversation.familyId) fail(409, "FAMILY_NOT_LINKED", "Link this conversation to a family before replying.");
    if (!conversation.lastInboundAt) fail(409, "NO_INCOMING_TEXT", "This family has not texted yet.");
    // Late replies are only for a parent who wrote recently.
    const checkedAt = now ?? new Date();
    const age = +checkedAt - +new Date(conversation.lastInboundAt);
    const recent = age >= 0 && age < REPLY_WINDOW_MS;
    const result = await policy.checkSms({ familyId: conversation.familyId, labId, purpose: "replies", transaction, now: checkedAt, overrideQuietHours: outsideHours === true && recent });
    if (!recent && outsideHours && result.reasons.includes("QUIET_HOURS")) {
      fail(409, "REPLY_WINDOW_CLOSED", "Only replies to texts received in the past 24 hours can be sent outside texting hours.");
    }
    if (result.reasons.length) refuse(result.reasons);
    if (result.phone !== conversation.phone) fail(409, "NUMBER_CHANGED", "This is no longer the family's number for texts.");
    return { conversation, ...result };
  };

  const reserved = await inTransaction(null, async (transaction) => {
    const sender = await lockSender(labId, transaction);
    const again = await model.smsMessage.findOne({ where: { operationKey }, transaction });
    if (again) return { existing: again };
    const { conversation, phone, facts } = await check(transaction);
    if (!sender.displayName) fail(409, "LAB_NAME_MISSING", "Set how texts name this lab first.");
    const text = finish(body, { lab: sender.displayName, first: await isFirstMessage(sender.id, phone, transaction) });
    const { segments, level } = measure(text);
    if (level === "refuse") fail(400, "TEXT_TOO_LONG", "This text is too long. Shorten it or send an email.");
    const busy = await model.smsMessage.count({ where: { conversationId: conversation.id, direction: "out", state: UNSETTLED }, transaction });
    if (busy) fail(409, "TEXT_UNSETTLED", "It is not yet known whether your last text was sent. Check it before sending another.");
    await checkLimits(labId, segments, now ?? new Date(), transaction);
    return model.smsMessage.create({
      senderId: sender.id, labId, conversationId: conversation.id, familyId: conversation.familyId, scheduleId: conversation.scheduleId,
      direction: "out", type: "Reply", body: text, fromNumber: sender.phoneNumber, toNumber: phone, state: "pending", segments, actorId,
      overrideReason: outsideHours === true && !policy.withinTextingHours(now ?? new Date(), facts.timeZone) ? "Reply to a parent outside texting hours" : null,
      reference: newReference(), operationKey,
    }, { transaction });
  });
  if (reserved.existing) return publicResult(reserved.existing);
  const done = await dispatch(reserved, async (transaction, row) => {
    const { conversation, phone } = await check(transaction);
    if (conversation.familyId !== row.familyId || phone !== row.toNumber || conversation.scheduleId !== row.scheduleId) {
      fail(409, "CONVERSATION_CHANGED", "The conversation changed. Review it before replying.");
    }
  });
  if (["accepted", "sent", "delivered"].includes(done.state)) {
    // A parent may have texted again while Twilio was accepting the reply.
    await inTransaction(null, async transaction => {
      const conversation = await model.smsConversation.findByPk(done.conversationId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!conversation) return;
      const newer = await model.smsMessage.count({ where: { conversationId: conversation.id, direction: "in", id: { [Op.gt]: done.id } }, transaction });
      await conversation.update({ lastOutboundAt: new Date(), ...(!newer && conversation.status !== "resolved" ? { status: "waiting" } : {}) }, { transaction });
    });
  }
  return publicResult(done);
}

/** A sample text to an allowlisted internal number. Never uses family data. */
async function sendTest({ labId, actorId, to, type, requestId, now = new Date() }) {
  const operationKey = keyFor(labId, actorId, requestId, "test");
  const phone = normalizeCanadianPhone(to);
  if (!phone || !config.testNumbers().includes(phone)) fail(400, "NOT_A_TEST_NUMBER", "Test texts can only go to the approved test numbers.");
  if (!BOOKING_TYPES.includes(type)) fail(400, "TYPE_NOT_AVAILABLE", "Choose a kind of text to test.");
  const check = async (transaction) => {
    if (!policy.smsEnabled()) refuse(["SMS_OFF"]);
    const sender = await lockSender(labId, transaction);
    if (!sender || !sender.displayName) refuse(["LAB_OFF"]);
    if (await model.smsOptOut.findOne({ where: { activePhone: phone }, transaction, lock: transaction.LOCK.UPDATE })) refuse(["NUMBER_BLOCKED"]);
    if (await model.smsSenderBlock.findOne({ where: { senderId: sender.id, phone, status: "blocked" }, transaction, lock: transaction.LOCK.UPDATE })) refuse(["SENDER_BLOCKED"]);
    return sender;
  };
  const message = await inTransaction(null, async (transaction) => {
    const sender = await check(transaction);
    const again = await model.smsMessage.findOne({ where: { operationKey }, transaction });
    if (again) {
      if (again.type !== "Test" || again.toNumber !== phone) fail(409, "REQUEST_CHANGED", "Use a new request ID for a different test.");
      return { existing: again };
    }
    const recent = await model.smsMessage.count({ where: { labId, type: "Test", createdAt: { [Op.gt]: new Date(+now - 24 * 60 * 60 * 1000) } }, transaction });
    if (recent >= 10) fail(429, "TEST_LIMIT", "This lab has sent 10 test texts today.");
    const { body } = await wordingFor(labId, type, transaction);
    const text = `[TEST] ${renderTemplate(type, { lab: sender.displayName, when: "Mon, Jan 5 at 10:00 AM", where: placeOf(null, sender) }, { body, firstMessage: true })}`;
    const { segments, level } = measure(text);
    if (level === "refuse") fail(400, "TEXT_TOO_LONG", "This text is too long.");
    await checkLimits(labId, segments, now ?? new Date(), transaction);
    return model.smsMessage.create({
      senderId: sender.id, labId, direction: "out", type: "Test", body: text, fromNumber: sender.phoneNumber, toNumber: phone,
      state: "pending", segments, actorId, reference: newReference(), operationKey,
    }, { transaction });
  });
  if (message.existing) return publicResult(message.existing);
  return publicResult(await dispatch(message, check));
}

module.exports = { BOOKING_TYPES, UNSETTLED, preview, send, reply, sendTest };
