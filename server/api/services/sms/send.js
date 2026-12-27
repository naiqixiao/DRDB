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
const whatsappClient = require("../whatsapp/whatsappClient");
const whatsappConfig = require("../whatsapp/config");
const { normalizeWhatsAppNumber } = whatsappConfig;
const { analyzeTemplate, analyzeStoredTemplate, extractParts, variablesOf, renderWhatsAppBody } = require("../whatsapp/templates");

// Messages go to a family, never to a number given by the caller, so nothing
// here can message staff. The order is always: check, reserve, check again,
// mark dispatched, call the provider. An unclear answer is never retried;
// reconcile.js or staff settle it. SMS goes through Twilio, WhatsApp goes
// directly to Meta; both share this reservation and dispatch machinery.

// Invitations, follow-ups, thank-you notes and offers wait for a later phase of the plan.
const BOOKING_TYPES = ["Confirmation", "ScheduleUpdate", "Reminder", "Reschedule", "cancelledReminder", "noShowReminder"];
const UNSETTLED = ["pending", "dispatching", "uncertain"];
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const OPT_OUT = /reply[-\s]+stop\b/i;
const CHANNELS = ["sms", "whatsapp"];

const fail = (status, code, message, extra) => { throw Object.assign(new Error(message), { status, code }, extra); };
const refuse = (reasons) => fail(409, "SMS_NOT_ALLOWED", reasons.map(code => policy.REASONS[code] || code).join(" "), { reasons });
const checkChannel = (channel = "sms") => {
  if (!CHANNELS.includes(channel)) fail(400, "INVALID_CHANNEL", "Choose Text or WhatsApp.");
  return channel;
};
const collapse = value => String(value ?? "").replace(/\s+/g, " ").trim();

async function wordingFor(labId, type, transaction) {
  const saved = await model.smsTemplate.findOne({ where: { labId, type }, transaction });
  return saved ? { body: saved.body, version: saved.version } : { body: DEFAULT_TEMPLATES[type], version: 0 };
}

/** The number has never been told who is texting and how to stop. */
const isFirstMessage = async (senderId, phone, transaction) => !(await model.smsMessage.count({
  where: { senderId, channel: "sms", toNumber: phone, direction: "out", type: { [Op.ne]: "Test" }, state: ["accepted", "sent", "delivered"] }, transaction,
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

/**
 * Reload the chosen template from Meta and save what changed. Never call this
 * inside a transaction: the network may be slow, and the caller rechecks
 * against the saved copy. Returns null when the lab has chosen no template.
 */
async function refreshWhatsAppTemplate(labId, type) {
  const mapping = await model.whatsappTemplate.findOne({ where: { labId, type } });
  if (!mapping) return null;
  const fetchedId = mapping.templateId;
  let template = null;
  let gone = false;
  try {
    template = await whatsappClient.getTemplate(fetchedId);
  } catch (error) {
    // Meta says the template no longer exists: unusable, not an outage.
    if (error?.code === "META_REFUSED" && (error.metaCode === 100 || error.httpStatus === 404)) gone = true;
    else fail(503, "TEMPLATE_CHECK_FAILED", "The template could not be checked with Meta.");
  }
  if (!gone && (!template?.id || String(template.id) !== String(fetchedId))) fail(503, "TEMPLATE_CHECK_FAILED", "The template could not be checked with Meta.");
  // The fresh answer decides usability: buttons, a media header or positional
  // parameters do not survive the stored template fields, so an unusable
  // template is saved with no body and every later check sees it as unusable.
  const analysis = gone ? { usable: false, problem: "Template not found." } : analyzeTemplate(template, type);
  let values;
  if (gone) {
    values = { header: null, body: null, footer: null, checkedAt: new Date() };
  } else if (analysis.usable) {
    const { header, body, footer } = extractParts(template);
    values = {
      templateId: String(template.id), name: template.name, language: template.language,
      header: header ?? null, body: body ?? null, footer: footer ?? null, status: template.status, category: template.category,
      checkedAt: new Date(),
    };
  } else {
    values = { header: null, body: null, footer: null, status: template.status, category: template.category, checkedAt: new Date() };
  }
  // Only overwrite the row that still holds the template just fetched, so a
  // choice saved meanwhile is never clobbered.
  await model.whatsappTemplate.update(values, { where: { id: mapping.id, templateId: fetchedId } });
  return (await model.whatsappTemplate.findOne({ where: { labId, type } })) ?? mapping;
}

function prepareWhatsApp({ labId, scheduleId, appointmentIds, type, body, transaction, now = new Date(), refresh = false, automated = false }) {
  if (body != null) fail(400, "BODY_NOT_EDITABLE", "WhatsApp template wording cannot be edited here.");
  if (!BOOKING_TYPES.includes(type)) fail(400, "TYPE_NOT_AVAILABLE", "This kind of message can only be sent by email.");
  return (async () => {
    if (refresh && !transaction) await refreshWhatsAppTemplate(labId, type);
    const context = await loadContext({ labId, scheduleId, appointmentIds, emailType: type, requireSelection: true, transaction });
    const purpose = policy.smsPurpose(type, context.schedule, { automated });
    const mapping = await model.whatsappTemplate.findOne({ where: { labId, type }, transaction });
    const templateProblem = !mapping ? "missing" : !analyzeStoredTemplate(mapping, type).usable ? "unusable" : null;
    const { eligible, reasons, phone, facts } = await policy.checkSms({
      familyId: context.schedule.FK_Family, labId, purpose, now, transaction, channel: "whatsapp",
      templateMissing: templateProblem === "missing", templateUnusable: templateProblem === "unusable",
    });
    const { sender, timeZone } = facts;
    if (!sender?.displayName || templateProblem) {
      return { context, purpose, eligible: false, reasons, phone, sender, templateProblem, body: null, segments: 0, encoding: null, level: null, token: null, warnings: [] };
    }
    const online = context.presentation?.appointments.some(({ studyType }) => studyType === "Online");
    const whereValue = online || !sender.visitLocation ? "" : collapse(sender.visitLocation);
    const variables = variablesOf(mapping.body);
    if (variables.includes("where") && !whereValue) fail(409, "VISIT_LOCATION_MISSING", "This template needs a visit location, but none is set for this visit.");
    const time = context.schedule.AppointmentTime;
    const when = time ? formatDateInTimezone(time, "ddd, MMM D [at] h:mm A", timeZone) : "";
    const values = { lab: collapse(sender.displayName), when: collapse(when), where: whereValue };
    const rendered = renderWhatsAppBody(mapping.body, values);
    const message = [mapping.header, rendered, mapping.footer].filter(Boolean).join("\n");
    const tomorrow = moment.tz(now, timeZone).add(1, "day").format("YYYY-MM-DD");
    if (/\btomorrow\b/i.test(message) && time && moment.tz(time, timeZone).format("YYYY-MM-DD") !== tomorrow) {
      fail(409, "NOT_TOMORROW", "The template says the visit is tomorrow, but it is not. Choose another template or kind of message.");
    }
    return {
      context, purpose, eligible, reasons, phone, sender, body: message, segments: 1, encoding: null, level: "ok",
      warnings: [
        ...contentWarnings(message, context.presentation),
        ...(context.purpose === "appointment" && when && !message.includes(when) ? [`The message does not show the saved visit time: ${when}.`] : []),
        ...(mapping.category === "MARKETING" ? ["This template is MARKETING, so Meta may not deliver it."] : []),
      ],
      // No checkedAt: it changes on every recheck, so it would stale every preview.
      token: fingerprint([bookingRevision(context.schedule), context.labId, type, context.selection, context.presentation,
        sender.id, sender.phoneNumberId, sender.wabaId, sender.phoneNumber, sender.displayName, sender.visitLocation,
        mapping.templateId, mapping.name, mapping.language, mapping.body, mapping.footer, mapping.status, mapping.category, phone, message]),
      templateName: mapping.name, templateLanguage: mapping.language,
      parameters: [...new Set(variables)].map(name => ({ name, value: values[name] })),
    };
  })();
}

/** Build one booking message and everything that decides whether it may be sent. Changes nothing. */
async function prepare({ labId, scheduleId, appointmentIds, type, body, transaction, now = new Date(), channel = "sms", refresh = false, automated = false }) {
  channel = checkChannel(channel);
  if (channel === "whatsapp") return prepareWhatsApp({ labId, scheduleId, appointmentIds, type, body, transaction, now, refresh, automated });
  if (!BOOKING_TYPES.includes(type)) fail(400, "TYPE_NOT_AVAILABLE", "This kind of message can only be sent by email.");
  const context = await loadContext({ labId, scheduleId, appointmentIds, emailType: type, requireSelection: true, transaction });
  const purpose = policy.smsPurpose(type, context.schedule, { automated });
  const { eligible, reasons, phone, facts } = await policy.checkSms({ familyId: context.schedule.FK_Family, labId, purpose, now, transaction, channel: "sms" });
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
  // Automatic messages always name the lab and carry the opt-out, even when
  // they are not the family's first message or the saved wording lacks them.
  const effectiveFirst = automated ? true : first;
  const message = finish(text, { lab: sender.displayName, first: effectiveFirst });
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
    token: fingerprint([bookingRevision(context.schedule), context.labId, type, context.selection, context.presentation, sender.id, sender.phoneNumber, sender.messagingServiceSid, sender.displayName, sender.visitLocation, template.version, phone, message, effectiveFirst]),
  };
}

const publicPreview = (result, channel = "sms") => ({
  body: result.body ?? null, segments: result.segments ?? 0, encoding: result.encoding ?? null, level: result.level ?? null,
  warnings: result.warnings || [], token: result.token ?? null, eligible: result.eligible,
  to: result.phone ? maskPhone(result.phone) : null, reasons: (result.reasons || []).map(code => ({ code, message: policy.REASONS[code] })),
  channel, editable: channel === "sms",
});

async function preview(options) {
  const channel = checkChannel(options.channel);
  const result = await prepare({ ...options, channel, refresh: channel === "whatsapp" });
  return publicPreview(result, channel);
}

const publicResult = message => ({ id: message.id, state: message.state, errorCode: message.errorCode, segments: message.segments, conversationId: message.conversationId });

async function checkLimits(labId, segments, now, transaction, channel = "sms") {
  channel = checkChannel(channel);
  const where = { labId, direction: "out", channel, createdAt: { [Op.gt]: new Date(+now - 24 * 60 * 60 * 1000) } };
  if (channel === "whatsapp") {
    const count = await model.smsMessage.count({ where, transaction });
    if (count + 1 > whatsappConfig.dailyMessages()) fail(429, "DAILY_LIMIT", "This lab has reached its daily limit for WhatsApp messages.");
    return;
  }
  const [count, used] = [await model.smsMessage.count({ where, transaction }), Number(await model.smsMessage.sum("segments", { where, transaction })) || 0];
  if (count + 1 > config.dailyMessages() || used + segments > config.dailySegments()) {
    fail(429, "DAILY_LIMIT", "This lab has reached its daily limit for texts.");
  }
}

/** One conversation per lab sender and family number, on one channel. */
async function conversationFor({ sender, phone, familyId, scheduleId, transaction, channel = "sms" }) {
  const where = { senderId: sender.id, channel, phone, familyId };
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
 * released before the provider is called: a STOP in that instant cannot recall the message,
 * but later messages are refused here.
 */
const lockSender = (labId, transaction, channel = "sms") =>
  (channel === "whatsapp" ? model.whatsappSender : model.smsSender).findOne({ where: { labId }, transaction, lock: transaction.LOCK.UPDATE });

/**
 * Hand a reserved message to its provider. `recheck` runs under lock and throws if the
 * message may no longer be sent; it returns the fresh preparation, which the WhatsApp
 * transport needs for the template name, language and parameters. Only a row still
 * pending is dispatched, and only once.
 */
async function dispatch({ id, labId, channel = "sms" }, recheck) {
  channel = checkChannel(channel);
  let claimed;
  try {
    claimed = await inTransaction(null, async (transaction) => {
      const sender = await lockSender(labId, transaction, channel);
      const message = await model.smsMessage.findOne({ where: { id, state: "pending", channel }, transaction, lock: transaction.LOCK.UPDATE });
      if (!message) return null;
      if (!sender || sender.id !== message.senderId || sender.phoneNumber !== message.fromNumber) {
        fail(409, "SENDER_CHANGED", "The lab number changed. Review the message again.");
      }
      const fresh = await recheck(transaction, message, sender);
      await message.update({ state: "dispatching", dispatchedAt: new Date() }, { transaction });
      return { message, sender, fresh };
    });
  } catch (error) {
    // Nothing was handed to the provider, so this is safe to close.
    await model.smsMessage.update({ state: "failed", errorCode: "NOT_SENT", completedAt: new Date() }, { where: { id, state: "pending", channel } });
    throw error;
  }
  if (!claimed) return model.smsMessage.findByPk(id);

  const { message, sender, fresh } = claimed;
  try {
    if (channel === "whatsapp") {
      const sent = message.type === "Reply"
        ? await whatsappClient.sendText({ phoneNumberId: sender.phoneNumberId, to: message.toNumber, body: message.body, reference: message.reference })
        : await whatsappClient.sendTemplate({
            phoneNumberId: sender.phoneNumberId, to: message.toNumber, name: fresh?.templateName,
            language: fresh?.templateLanguage, parameters: fresh?.parameters || [], reference: message.reference,
          });
      await recordStatus({ reference: message.reference, sid: sent.id, status: sent.status || "accepted", channel: "whatsapp", sender });
    } else {
      const sent = await client.sendMessage({
        from: message.fromNumber, to: message.toNumber, body: message.body, reference: message.reference,
        messagingServiceSid: sender.messagingServiceSid, statusCallback: config.statusCallback(message.reference),
      });
      await recordStatus({ reference: message.reference, sid: sent.sid, status: sent.status || "accepted", errorCode: sent.errorCode, channel: "sms" });
    }
  } catch (error) {
    if (error.definitive || String(error.code) === "21610") {
      await recordStatus({
        reference: message.reference, status: "failed", channel,
        errorCode: channel === "whatsapp" && error.metaCode != null ? String(error.metaCode) : error.code,
      });
    } else {
      // The provider may have accepted it. Never resend.
      await model.smsMessage.update({ state: "uncertain" }, { where: { id, state: "dispatching", channel } });
    }
  }
  return model.smsMessage.findByPk(id);
}

async function send({ labId, actorId, scheduleId, appointmentIds, type, body, token, requestId, now, channel = "sms" }) {
  channel = checkChannel(channel);
  const operationKey = keyFor(labId, actorId, requestId, channel === "whatsapp" ? "whatsapp" : "manual");
  const prior = await model.smsMessage.findOne({ where: { operationKey, channel } });
  if (prior) return publicResult(prior);
  if (!token) fail(409, "PREVIEW_REQUIRED", "Preview the message before sending it.");
  // The template is rechecked with Meta before the reservation, outside any transaction.
  if (channel === "whatsapp") await refreshWhatsAppTemplate(labId, type);

  const reserved = await inTransaction(null, async (transaction) => {
    await lockSender(labId, transaction, channel);
    const again = await model.smsMessage.findOne({ where: { operationKey, channel }, transaction });
    if (again) return { existing: again };
    const ready = await prepare({ labId, scheduleId, appointmentIds, type, body, transaction, now, channel });
    if (ready.reasons.length) refuse(ready.reasons);
    if (!ready.token) fail(409, "LAB_NAME_MISSING", "Set how messages name this lab first.");
    if (ready.token !== token) fail(409, "PREVIEW_STALE", "Something changed. Review the updated message before sending.");
    if (ready.level === "refuse") fail(400, "TEXT_TOO_LONG", "This message is too long. Shorten it or send an email.");
    // A visit blocks on either channel, so this query has no channel filter.
    const busy = await model.smsMessage.count({ where: { scheduleId: ready.context.schedule.id, direction: "out", state: UNSETTLED }, transaction });
    if (busy) fail(409, "TEXT_UNSETTLED", "It is not yet known whether an earlier message for this visit was sent. Check it before sending another.");
    await checkLimits(ready.context.labId, ready.segments, now ?? new Date(), transaction, channel);
    const familyId = ready.context.schedule.FK_Family;
    const conversation = await conversationFor({ sender: ready.sender, phone: ready.phone, familyId, scheduleId: ready.context.schedule.id, transaction, channel });
    const message = await model.smsMessage.create({
      senderId: ready.sender.id, labId: ready.context.labId, channel, conversationId: conversation.id, familyId, scheduleId: ready.context.schedule.id,
      appointmentIds: JSON.stringify(ready.context.appointmentIds), bookingGeneration: ready.context.schedule.BookingGeneration,
      direction: "out", type, body: ready.body, fromNumber: ready.sender.phoneNumber, toNumber: ready.phone,
      state: "pending", segments: ready.segments, actorId, reference: newReference(), operationKey,
    }, { transaction });
    return { message, ready };
  });
  if (reserved.existing) return publicResult(reserved.existing);

  const { message, ready } = reserved;
  // Recheck the template once more before dispatch, still outside any transaction.
  if (channel === "whatsapp") {
    try {
      await refreshWhatsAppTemplate(labId, type);
    } catch (error) {
      // Nothing was handed to the provider, so close the row like dispatch
      // does; left pending it would block this visit forever.
      await model.smsMessage.update({ state: "failed", errorCode: "NOT_SENT", completedAt: new Date() },
        { where: { id: message.id, state: "pending", channel } });
      throw error;
    }
  }
  // Never spread a model instance: id and labId are prototype getters.
  const done = await dispatch({ id: message.id, labId: message.labId, channel }, async (transaction, row) => {
    const fresh = await prepare({ labId, scheduleId, appointmentIds, type, body, transaction, now, channel });
    if (fresh.reasons.length) refuse(fresh.reasons);
    if (fresh.token !== ready.token || fresh.context.schedule.FK_Family !== row.familyId || fresh.phone !== row.toNumber) {
      fail(409, "PREVIEW_STALE", "Something changed. Review the updated message before sending.");
    }
    return fresh;
  });
  if (["accepted", "sent", "delivered"].includes(done.state)) {
    await model.smsConversation.update({ lastOutboundAt: new Date() }, { where: { id: message.conversationId } });
  }
  return publicResult(done);
}

/** An earlier attempt of the same reminder. NOT_SENT never reached the provider, so the next channel may be tried. */
function priorReminder(message) {
  if (message.state === "failed" && message.errorCode === "NOT_SENT") {
    fail(409, "NOT_SENT", "This reminder was refused before it was sent.", { preDispatch: true });
  }
  return { ...publicResult(message), prior: true };
}

/**
 * An automated family reminder. Same reservation and dispatch machinery as a
 * manual send, but actorId is null, the purpose is 'reminders', there is no
 * preview token, and the operation key is derived from the shared
 * ReminderDelivery row so a retry can never send a second reminder.
 * Errors thrown before anything is handed to the provider carry
 * `preDispatch: true`; the caller may then try the next candidate channel.
 */
async function sendAutomatedReminder({ labId, scheduleId, appointmentIds, type = "Reminder", channel = "sms", deliveryId, bookingGeneration, expectedTime, expectedFamilyId, now }) {
  const internal = channel === "whatsapp" ? "whatsapp" : "sms";
  const deliveryChannel = internal === "whatsapp" ? "whatsapp" : "text";
  if (!Number.isInteger(Number(deliveryId)) || Number(deliveryId) <= 0) fail(400, "DELIVERY_REQUIRED", "An automated reminder needs its delivery.");
  const operationKey = `reminder:${deliveryId}:${deliveryChannel}`;
  const prior = await model.smsMessage.findOne({ where: { operationKey, channel: internal } });
  if (prior) return priorReminder(prior);
  // With message reminders off this is an email reminder, as today. A stale
  // delivery row can still carry a text channel, so refuse here too.
  if (process.env.MESSAGE_REMINDERS_ENABLED !== "true") {
    fail(409, "MESSAGE_REMINDERS_DISABLED", "Automatic text and WhatsApp reminders are turned off.", { preDispatch: true });
  }
  if (internal === "whatsapp") {
    try { await refreshWhatsAppTemplate(labId, type); }
    catch (error) { error.preDispatch = true; throw error; }
  }
  let reserved;
  try {
    reserved = await inTransaction(null, async (transaction) => {
      await lockSender(labId, transaction, internal);
      const again = await model.smsMessage.findOne({ where: { operationKey, channel: internal }, transaction });
      if (again) return { existing: again };
      const ready = await prepare({ labId, scheduleId, appointmentIds, type, transaction, now, channel: internal, automated: true });
      if ((bookingGeneration != null && Number(ready.context.schedule.BookingGeneration) !== Number(bookingGeneration)) ||
          (expectedTime != null && +new Date(ready.context.schedule.AppointmentTime) !== +new Date(expectedTime)) ||
          (expectedFamilyId != null && Number(ready.context.schedule.FK_Family) !== Number(expectedFamilyId))) {
        fail(409, "BOOKING_CHANGED", "The booking changed.");
      }
      if (ready.reasons.length) refuse(ready.reasons);
      if (!ready.token) fail(409, "LAB_NAME_MISSING", "Set how messages name this lab first.");
      if (ready.level === "refuse") fail(400, "TEXT_TOO_LONG", "This message is too long. Shorten it or send an email.");
      const busy = await model.smsMessage.count({ where: { scheduleId: ready.context.schedule.id, direction: "out", state: UNSETTLED }, transaction });
      if (busy) fail(409, "TEXT_UNSETTLED", "It is not yet known whether an earlier message for this visit was sent. Check it before sending another.");
      await checkLimits(ready.context.labId, ready.segments, now ?? new Date(), transaction, internal);
      const familyId = ready.context.schedule.FK_Family;
      const conversation = await conversationFor({ sender: ready.sender, phone: ready.phone, familyId, scheduleId: ready.context.schedule.id, transaction, channel: internal });
      const message = await model.smsMessage.create({
        senderId: ready.sender.id, labId: ready.context.labId, channel: internal, conversationId: conversation.id, familyId, scheduleId: ready.context.schedule.id,
        appointmentIds: JSON.stringify(ready.context.appointmentIds), bookingGeneration: ready.context.schedule.BookingGeneration,
        direction: "out", type, body: ready.body, fromNumber: ready.sender.phoneNumber, toNumber: ready.phone,
        state: "pending", segments: ready.segments, actorId: null, reference: newReference(), operationKey,
      }, { transaction });
      return { message, ready };
    });
  } catch (error) { error.preDispatch = true; throw error; }
  if (reserved.existing) return priorReminder(reserved.existing);
  const { message, ready } = reserved;
  if (internal === "whatsapp") {
    try { await refreshWhatsAppTemplate(labId, type); }
    catch (error) {
      await model.smsMessage.update({ state: "failed", errorCode: "NOT_SENT", completedAt: new Date() },
        { where: { id: message.id, state: "pending", channel: internal } });
      error.preDispatch = true; throw error;
    }
  }
  let done;
  try {
    done = await dispatch({ id: message.id, labId: message.labId, channel: internal }, async (transaction, row) => {
      const fresh = await prepare({ labId, scheduleId, appointmentIds, type, transaction, now, channel: internal, automated: true });
      if (fresh.reasons.length) refuse(fresh.reasons);
      if (fresh.token !== ready.token || fresh.context.schedule.FK_Family !== row.familyId || fresh.phone !== row.toNumber) {
        fail(409, "PREVIEW_STALE", "Something changed. Review the updated message before sending.");
      }
      return fresh;
    });
  } catch (error) {
    // dispatch() can also throw after the provider was called (for example
    // a database error saving the result). Reread the row: only a message
    // that was never dispatched is preDispatch; anything else, or an
    // unreadable row, is uncertain and must never be retried as a send.
    error.smsMessageId = message.id;
    let current = null;
    try { current = await model.smsMessage.findByPk(message.id); } catch { current = null; }
    if (current && (current.state === "pending" || (current.state === "failed" && current.errorCode === "NOT_SENT"))) {
      error.preDispatch = true;
    } else {
      error.uncertain = true;
    }
    throw error;
  }
  if (["accepted", "sent", "delivered"].includes(done.state)) {
    await model.smsConversation.update({ lastOutboundAt: new Date() }, { where: { id: message.conversationId } });
  }
  return publicResult(done);
}

/** A staff answer to a parent's message. The channel comes from the conversation, never the request. */
async function reply({ labId, actorId, conversationId, body, requestId, outsideHours = false, now }) {
  const operationKey = keyFor(labId, actorId, requestId);
  const prior = await model.smsMessage.findOne({ where: { operationKey } });
  if (prior) return publicResult(prior);
  if (typeof body !== "string" || !toPlainText(body)) fail(400, "TEXT_REQUIRED", "Write the message first.");

  const check = async (transaction, activeSender) => {
    const conversation = await model.smsConversation.findOne({ where: { id: positiveInt(conversationId), labId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!conversation) fail(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    const channel = conversation.channel || "sms";
    if (!conversation.familyId) fail(409, "FAMILY_NOT_LINKED", "Link this conversation to a family before replying.");
    if (!conversation.lastInboundAt) fail(409, "NO_INCOMING_TEXT", "This family has not messaged yet.");
    const checkedAt = now ?? new Date();
    const age = +checkedAt - +new Date(conversation.lastInboundAt);
    const recent = age >= 0 && age < REPLY_WINDOW_MS;
    // A message to a retired lab number cannot open a window on its replacement.
    if (channel === "whatsapp" && (!conversation.lastInboundPhoneNumberId ||
        conversation.lastInboundPhoneNumberId !== activeSender?.phoneNumberId)) {
      fail(409, "REPLY_WINDOW_CLOSED", "Wait for a WhatsApp message to the current lab number before replying.");
    }
    // The 24-hour WhatsApp window never yields to outsideHours.
    if (channel === "whatsapp" && !recent) fail(409, "REPLY_WINDOW_CLOSED", "WhatsApp replies are only possible within 24 hours of the family's last message.");
    const result = await policy.checkSms({
      familyId: conversation.familyId, labId, purpose: "replies", transaction, now: checkedAt, channel,
      overrideQuietHours: outsideHours === true && (channel === "whatsapp" || recent),
    });
    if (channel === "sms" && !recent && outsideHours && result.reasons.includes("QUIET_HOURS")) {
      fail(409, "REPLY_WINDOW_CLOSED", "Only replies to texts received in the past 24 hours can be sent outside texting hours.");
    }
    if (result.reasons.length) refuse(result.reasons);
    if (result.phone !== conversation.phone) fail(409, "NUMBER_CHANGED", "This is no longer the family's number for messages.");
    return { conversation, channel, ...result };
  };

  // Read the channel before the transaction, so the sender lock is again the
  // first statement inside it and serializes concurrent replies.
  const peek = await model.smsConversation.findOne({ where: { id: positiveInt(conversationId), labId } });
  const channel = peek?.channel || "sms";
  const reserved = await inTransaction(null, async (transaction) => {
    const sender = await lockSender(labId, transaction, channel);
    const again = await model.smsMessage.findOne({ where: { operationKey }, transaction });
    if (again) return { existing: again };
    const { conversation, phone, facts } = await check(transaction, sender);
    if (!sender) fail(409, channel === "whatsapp" ? "WHATSAPP_LAB_OFF" : "LAB_NAME_MISSING", "Set up this channel for the lab first.");
    let text, segments, level;
    if (channel === "whatsapp") {
      text = toPlainText(body);
      if (text.length > 1000) fail(400, "TEXT_TOO_LONG", "WhatsApp replies are at most 1000 characters.");
      segments = 1; level = "ok";
    } else {
      if (!sender.displayName) fail(409, "LAB_NAME_MISSING", "Set how texts name this lab first.");
      text = finish(body, { lab: sender.displayName, first: await isFirstMessage(sender.id, phone, transaction) });
      ({ segments, level } = measure(text));
      if (level === "refuse") fail(400, "TEXT_TOO_LONG", "This text is too long. Shorten it or send an email.");
    }
    const busy = await model.smsMessage.count({ where: { conversationId: conversation.id, direction: "out", state: UNSETTLED }, transaction });
    if (busy) fail(409, "TEXT_UNSETTLED", "It is not yet known whether your last message was sent. Check it before sending another.");
    await checkLimits(labId, segments, now ?? new Date(), transaction, channel);
    return model.smsMessage.create({
      senderId: sender.id, labId, channel, conversationId: conversation.id, familyId: conversation.familyId, scheduleId: conversation.scheduleId,
      direction: "out", type: "Reply", body: text, fromNumber: sender.phoneNumber, toNumber: phone, state: "pending", segments, actorId,
      overrideReason: outsideHours === true && !policy.withinTextingHours(now ?? new Date(), facts.timeZone) ? "Reply to a parent outside texting hours" : null,
      reference: newReference(), operationKey,
    }, { transaction });
  });
  if (reserved.existing) return publicResult(reserved.existing);
  const done = await dispatch({ id: reserved.id, labId: reserved.labId, channel }, async (transaction, row, sender) => {
    const { conversation, phone } = await check(transaction, sender);
    if (conversation.familyId !== row.familyId || phone !== row.toNumber || conversation.scheduleId !== row.scheduleId) {
      fail(409, "CONVERSATION_CHANGED", "The conversation changed. Review it before replying.");
    }
    return null;
  });
  if (["accepted", "sent", "delivered"].includes(done.state)) {
    await inTransaction(null, async transaction => {
      const conversation = await model.smsConversation.findByPk(done.conversationId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!conversation) return;
      const newer = await model.smsMessage.count({ where: { conversationId: conversation.id, direction: "in", id: { [Op.gt]: done.id } }, transaction });
      await conversation.update({ lastOutboundAt: new Date(), ...(!newer && conversation.status !== "resolved" ? { status: "waiting" } : {}) }, { transaction });
    });
  }
  return publicResult(done);
}

/** Sample values for a test send, which never uses family data. */
const TEST_WHEN = "Mon, Jan 5 at 10:00 AM";

function whatsappTestValues(sender, mapping) {
  const whereValue = sender.visitLocation ? collapse(sender.visitLocation) : "";
  if (variablesOf(mapping.body).includes("where") && !whereValue) {
    fail(409, "VISIT_LOCATION_MISSING", "This template needs a visit location, but none is set for the lab.");
  }
  const values = { lab: collapse(sender.displayName), when: TEST_WHEN, where: whereValue };
  return { values, parameters: [...new Set(variablesOf(mapping.body))].map(name => ({ name, value: values[name] })) };
}

/** A sample message to an allowlisted internal number. Never uses family data. */
async function sendTest({ labId, actorId, to, type, requestId, now = new Date(), channel = "sms" }) {
  channel = checkChannel(channel);
  if (channel === "whatsapp") return sendWhatsAppTest({ labId, actorId, to, type, requestId, now });
  const operationKey = keyFor(labId, actorId, requestId, "test");
  const phone = normalizeCanadianPhone(to);
  if (!phone || !config.testNumbers().includes(phone)) fail(400, "NOT_A_TEST_NUMBER", "Test texts can only go to the approved test numbers.");
  if (!BOOKING_TYPES.includes(type)) fail(400, "TYPE_NOT_AVAILABLE", "Choose a kind of text to test.");
  const check = async (transaction) => {
    if (!policy.smsEnabled()) refuse(["SMS_OFF"]);
    const sender = await lockSender(labId, transaction, "sms");
    if (!sender || !sender.displayName) refuse(["LAB_OFF"]);
    if (await model.smsOptOut.findOne({ where: { activePhone: phone }, transaction, lock: transaction.LOCK.UPDATE })) refuse(["NUMBER_BLOCKED"]);
    if (await model.smsSenderBlock.findOne({ where: { senderId: sender.id, phone, status: "blocked" }, transaction, lock: transaction.LOCK.UPDATE })) refuse(["SENDER_BLOCKED"]);
    return sender;
  };
  const message = await inTransaction(null, async (transaction) => {
    const sender = await check(transaction);
    const again = await model.smsMessage.findOne({ where: { operationKey, channel: "sms" }, transaction });
    if (again) {
      if (again.type !== "Test" || again.toNumber !== phone) fail(409, "REQUEST_CHANGED", "Use a new request ID for a different test.");
      return { existing: again };
    }
    const recent = await model.smsMessage.count({ where: { labId, channel: "sms", type: "Test", createdAt: { [Op.gt]: new Date(+now - 24 * 60 * 60 * 1000) } }, transaction });
    if (recent >= 10) fail(429, "TEST_LIMIT", "This lab has sent 10 test texts today.");
    const { body } = await wordingFor(labId, type, transaction);
    const text = `[TEST] ${renderTemplate(type, { lab: sender.displayName, when: TEST_WHEN, where: placeOf(null, sender) }, { body, firstMessage: true })}`;
    const { segments, level } = measure(text);
    if (level === "refuse") fail(400, "TEXT_TOO_LONG", "This text is too long.");
    await checkLimits(labId, segments, now ?? new Date(), transaction, "sms");
    return model.smsMessage.create({
      senderId: sender.id, labId, channel: "sms", direction: "out", type: "Test", body: text, fromNumber: sender.phoneNumber, toNumber: phone,
      state: "pending", segments, actorId, reference: newReference(), operationKey,
    }, { transaction });
  });
  if (message.existing) return publicResult(message.existing);
  return publicResult(await dispatch({ id: message.id, labId: message.labId, channel: "sms" }, check));
}

async function sendWhatsAppTest({ labId, actorId, to, type, requestId, now = new Date() }) {
  const operationKey = keyFor(labId, actorId, requestId, "test:whatsapp");
  const phone = normalizeWhatsAppNumber(to);
  if (!phone || !whatsappConfig.testNumbers().includes(phone)) fail(400, "NOT_A_TEST_NUMBER", "Test messages can only go to the approved test numbers.");
  if (!BOOKING_TYPES.includes(type)) fail(400, "TYPE_NOT_AVAILABLE", "Choose a kind of message to test.");
  if (!await refreshWhatsAppTemplate(labId, type)) fail(409, "WHATSAPP_TEMPLATE_MISSING", "No WhatsApp template is chosen for this kind of message.");
  const check = async (transaction) => {
    if (!policy.whatsappEnabled()) refuse(["WHATSAPP_OFF"]);
    const sender = await lockSender(labId, transaction, "whatsapp");
    if (!sender || !sender.displayName) refuse(["WHATSAPP_LAB_OFF"]);
    if (await model.smsOptOut.findOne({ where: { activePhone: phone }, transaction, lock: transaction.LOCK.UPDATE })) refuse(["NUMBER_BLOCKED"]);
    const mapping = await model.whatsappTemplate.findOne({ where: { labId, type }, transaction });
    if (!mapping) fail(409, "WHATSAPP_TEMPLATE_MISSING", "No WhatsApp template is chosen for this kind of message.");
    if (!analyzeStoredTemplate(mapping, type).usable) fail(400, "TEMPLATE_NOT_USABLE", "The chosen template is no longer usable.");
    const { values, parameters } = whatsappTestValues(sender, mapping);
    return { sender, mapping, parameters, body: [mapping.header, renderWhatsAppBody(mapping.body, values), mapping.footer].filter(Boolean).join("\n") };
  };
  const message = await inTransaction(null, async (transaction) => {
    const { sender, mapping, body } = await check(transaction);
    const again = await model.smsMessage.findOne({ where: { operationKey, channel: "whatsapp" }, transaction });
    if (again) {
      if (again.type !== "Test" || again.toNumber !== phone) fail(409, "REQUEST_CHANGED", "Use a new request ID for a different test.");
      return { existing: again };
    }
    const recent = await model.smsMessage.count({ where: { labId, channel: "whatsapp", type: "Test", createdAt: { [Op.gt]: new Date(+now - 24 * 60 * 60 * 1000) } }, transaction });
    if (recent >= 10) fail(429, "TEST_LIMIT", "This lab has sent 10 test messages today.");
    await checkLimits(labId, 1, now ?? new Date(), transaction, "whatsapp");
    return model.smsMessage.create({
      senderId: sender.id, labId, channel: "whatsapp", direction: "out", type: "Test", body, fromNumber: sender.phoneNumber, toNumber: phone,
      state: "pending", segments: 1, actorId, reference: newReference(), operationKey,
    }, { transaction });
  });
  if (message.existing) return publicResult(message.existing);
  // dispatch() rechecks through `check` and uses its template details.
  const done = await dispatch({ id: message.id, labId: message.labId, channel: "whatsapp" }, async (transaction, row) => {
    const fresh = await check(transaction);
    if (fresh.sender.id !== row.senderId || fresh.sender.phoneNumber !== row.fromNumber) fail(409, "SENDER_CHANGED", "The lab number changed. Review the test again.");
    if (fresh.body !== row.body) fail(409, "PREVIEW_STALE", "The test template changed. Review it again.");
    return { templateName: fresh.mapping.name, templateLanguage: fresh.mapping.language, parameters: fresh.parameters };
  });
  return publicResult(done);
}

module.exports = { BOOKING_TYPES, UNSETTLED, preview, send, reply, sendTest, sendAutomatedReminder, dispatch, refreshWhatsAppTemplate };
