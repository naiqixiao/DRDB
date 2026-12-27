/**
 * Shared automatic family reminders.
 *
 * One ReminderDelivery row per booking (lab, schedule, generation, visit
 * time) is reserved before anything is handed to a provider, whichever
 * channel sends the reminder: email, text (Twilio) or WhatsApp (Meta).
 * At most one primary reminder and one fallback go out per booking.
 *
 * The controller stays thin: this service owns channel choice, shared
 * checks, reservation, dispatch, fallback and follow-up. All model and
 * transport access goes through injectable dependencies so the logic can
 * be tested without a database or network.
 */
const { Op, UniqueConstraintError } = require("sequelize");
const model = require("../../models/DRDB");
const policy = require("./contactPolicy");
const { METHODS, defaultContactMethod } = require("./contactMethod");
const scheduleEmail = require("../scheduleEmailService");
const smsSend = require("../sms/send");
const emailUtil = require("../../utils/emailUtil");
const { openingForFamilyReminder } = require("../emailOpeningService");
const reminderTemplates = require("../../utils/reminderTemplates");
const { getEffectiveTimezone } = require("../timezoneService");
const log = require("../../controllers/log");
const reminderService = require("../reminderService");
const whatsappTemplates = require("../whatsapp/templates");

const STALE_RESERVED_MS = 10 * 60 * 1000;
const STAFF_REMINDER_STATES = ["pending", "dispatching", "uncertain", "accepted", "sent", "delivered"];
const EMAIL_UNCERTAIN_CODES = ["REMINDER_PENDING_VERIFICATION", "EMAIL_ACCEPTANCE_UNCERTAIN", "CONVERSATION_BUSY"];
const EMAIL_SKIPPED_CODES = ["PREVIEW_STALE", "VISIT_NOT_CONFIRMED", "FAMILY_MISMATCH", "APPOINTMENT_MISMATCH"];
const ACCEPTED_MESSAGE_STATES = ["accepted", "sent", "delivered"];
const OUTREACH_TYPES = ["Introduction", "Follow-up", "TimeOffer", "Confirmation", "ScheduleUpdate", "Reschedule", "cancelledReminder", "noShowReminder"];
const MESSAGE_CHANNELS = ["text", "whatsapp"];

const messageRemindersEnabled = () => process.env.MESSAGE_REMINDERS_ENABLED === "true";
const isUniqueViolation = (error) => error instanceof UniqueConstraintError ||
  error?.name === "SequelizeUniqueConstraintError" ||
  ["ER_DUP_ENTRY"].includes(error?.original?.code || error?.parent?.code);
const sameTime = (a, b) => a && b && new Date(a).getTime() === new Date(b).getTime();
const isPast = (time, now) => !time || new Date(time).getTime() <= new Date(now).getTime();
const labOf = (schedule) => schedule?.Appointments?.[0]?.Study?.Lab;
const labIdOf = (schedule) => Number(labOf(schedule)?.id);

function defaultDeps() {
  return {
    model,
    policy,
    scheduleEmail,
    smsSend,
    emailUtil: { sendLabEmail: emailUtil.sendLabEmail, sendAdminEmail: emailUtil.sendAdminEmail, getLabOAuth2Client: emailUtil.getLabOAuth2Client },
    opening: { openingForFamilyReminder },
    templates: reminderTemplates,
    timezone: { getEffectiveTimezone },
    log,
    reminderService,
    whatsappTemplates,
  };
}

function createReminderDelivery(deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const deliveryModel = () => d.model.reminderDelivery;

  const emailUsable = (schedule) => Boolean(schedule?.Family?.Email?.trim()) &&
    (schedule.Appointments || []).some((appointment) => appointment.Study?.ReminderTemplate);
  const hasReminderTemplate = (schedule) =>
    (schedule.Appointments || []).some((appointment) => appointment.Study?.ReminderTemplate);
  const isOnline = (schedule) =>
    (schedule.Appointments || []).some((appointment) => appointment.Study?.StudyType === "Online");

  // ─── Channel choice ──────────────────────────────────────────────

  function latestByTime(rows, timeField) {
    return [...rows].sort((a, b) => (+new Date(b[timeField] || 0) - +new Date(a[timeField] || 0)) ||
      (Number(b.id || 0) - Number(a.id || 0)))[0] || null;
  }

  async function historyChannel(schedule) {
    const labId = labIdOf(schedule);
    const candidates = [];
    const emailRows = await d.model.scheduleEmailMessage.findAll({
      where: {
        FK_Schedule: schedule.id, labId, direction: "out", state: "sent",
        sentAt: { [Op.ne]: null }, emailType: { [Op.in]: OUTREACH_TYPES },
      },
      include: [{ model: d.model.scheduleEmailThread, as: "Thread", attributes: ["bookingGeneration"] }],
      order: [["sentAt", "DESC"], ["id", "DESC"]],
    });
    for (const row of emailRows) {
      candidates.push({ channel: "email", at: row.sentAt, id: row.id, generation: row.Thread?.bookingGeneration });
    }
    const smsRows = await d.model.smsMessage.findAll({
      where: {
        scheduleId: schedule.id, labId, direction: "out",
        type: { [Op.in]: OUTREACH_TYPES },
        state: { [Op.in]: ACCEPTED_MESSAGE_STATES }, acceptedAt: { [Op.ne]: null },
      },
      order: [["acceptedAt", "DESC"], ["id", "DESC"]],
    });
    for (const row of smsRows) {
      candidates.push({
        channel: row.channel === "whatsapp" ? "whatsapp" : "text",
        at: row.acceptedAt, id: row.id, generation: row.bookingGeneration,
      });
    }
    if (!candidates.length) return null;
    const current = candidates.filter((candidate) => candidate.generation != null &&
      Number(candidate.generation) === Number(schedule.BookingGeneration));
    const pool = current.length ? current : candidates;
    return latestByTime(pool, "at")?.channel || null;
  }

  async function chooseChannel(schedule) {
    // With message reminders off the reminder is an email reminder, as
    // today, whatever the history or preference says.
    if (!messageRemindersEnabled()) return "email";
    if (isOnline(schedule) && emailUsable(schedule)) return "email";
    const fromHistory = await historyChannel(schedule);
    if (fromHistory) return fromHistory;
    const preference = schedule.Family?.PreferredChannel;
    if (preference === "sms") return "text";
    if (METHODS.includes(preference)) return preference;
    return defaultContactMethod(d.model.systemSetting, labIdOf(schedule));
  }

  async function messageUsable(channel, schedule, now) {
    if (!messageRemindersEnabled()) return false;
    const labId = labIdOf(schedule);
    if (!labId || !schedule.FK_Family) return false;
    const args = {
      familyId: schedule.FK_Family, labId,
      purpose: d.policy.smsPurpose("Reminder", schedule, { automated: true }),
      now, channel: channel === "whatsapp" ? "whatsapp" : "sms",
    };
    if (channel === "whatsapp") {
      const mapping = await d.model.whatsappTemplate.findOne({ where: { labId, type: "Reminder" } });
      const problem = !mapping ? "missing" : !d.whatsappTemplates.analyzeStoredTemplate(mapping, "Reminder").usable ? "unusable" : null;
      args.templateMissing = problem === "missing";
      args.templateUnusable = problem === "unusable";
    }
    const result = await d.policy.checkSms(args);
    return result.eligible && !result.reasons.length;
  }

  async function buildCandidates(schedule, chosen, now) {
    // As today, an email-first reminder for a study without any
    // ReminderTemplate means no reminder and no staff notice.
    if (chosen === "email" && !hasReminderTemplate(schedule)) return [];
    const usable = { email: emailUsable(schedule) };
    if (chosen === "email" && usable.email) return ["email", "staff-notice"];
    for (const channel of MESSAGE_CHANNELS) usable[channel] = await messageUsable(channel, schedule, now);
    const list = [];
    const push = (channel) => { if (channel && !list.includes(channel) && usable[channel]) list.push(channel); };
    push(chosen);
    if (chosen !== "email") {
      push("email");
      for (const channel of MESSAGE_CHANNELS) if (channel !== chosen) push(channel);
    } else if (!usable.email) {
      for (const channel of MESSAGE_CHANNELS) push(channel);
    }
    list.push("staff-notice");
    return list;
  }

  // ─── Shared checks ───────────────────────────────────────────────

  const hasChildMismatch = (schedule) => (schedule.Appointments || []).some((appointment) =>
    appointment.Child && Number(appointment.Child.FK_Family) !== Number(schedule.FK_Family));

  function sharedCheck(schedule, now) {
    if (!schedule || !schedule.Family) return false;
    if (d.policy.contactRestrictions(schedule.Family).length) return false;
    const labId = labIdOf(schedule);
    if (!labId || Number(schedule.Family.id) !== Number(schedule.FK_Family) || hasChildMismatch(schedule)) return false;
    if (schedule.Appointments.some(a => Number(a.FK_Family) !== Number(schedule.FK_Family) ||
        Number(a.Study?.FK_Lab) !== labId || (a.FK_Child != null && !a.Child))) return false;
    if (schedule.Status !== "Confirmed" || schedule.Completed === true || Number(schedule.Completed) === 1) return false;
    if (isPast(schedule.AppointmentTime, now)) return false;
    return true;
  }

  async function staffAlreadyReminded(schedule) {
    const rows = await d.model.smsMessage.findAll({
      where: {
        scheduleId: schedule.id, bookingGeneration: schedule.BookingGeneration,
        direction: "out", type: "Reminder", state: { [Op.in]: STAFF_REMINDER_STATES },
      },
    });
    if (rows.some(row => !String(row.operationKey || "").startsWith("reminder:"))) return true;
    // Staff can also send a manual email reminder. Its thread owns the booking generation.
    const emails = await d.model.scheduleEmailMessage.findAll({
      where: { FK_Schedule: schedule.id, labId: labIdOf(schedule), direction: "out", emailType: "Reminder",
        state: { [Op.in]: ["pending", "uncertain", "sent"] } },
      include: [{ model: d.model.scheduleEmailThread, as: "Thread", attributes: ["bookingGeneration"] }],
    });
    return emails.some(row => Number(row.Thread?.bookingGeneration) === Number(schedule.BookingGeneration) &&
      !String(row.operationKey || "").startsWith("reminder:"));
  }

  async function loadScheduleById(scheduleId) {
    return d.reminderService.getReminderScheduleById(scheduleId);
  }

  /** Reload the booking and re-run the shared checks. Returns a fresh schedule or null. */
  async function reloadBooking(schedule, now) {
    const fresh = await loadScheduleById(schedule.id);
    if (!fresh || labIdOf(fresh) !== labIdOf(schedule) || Number(fresh.FK_Family) !== Number(schedule.FK_Family)) return null;
    if (!sameTime(fresh.AppointmentTime, schedule.AppointmentTime) ||
        Number(fresh.BookingGeneration) !== Number(schedule.BookingGeneration)) return null;
    if (!sharedCheck(fresh, now)) return null;
    return fresh;
  }

  // The message for a delivery, whether or not smsMessageId was ever linked.
  async function findMessageByDeliveryId(deliveryId) {
    for (const channel of ["text", "whatsapp"]) {
      const row = await d.model.smsMessage.findOne({ where: { operationKey: `reminder:${deliveryId}:${channel}` } });
      // NOT_SENT was refused before the provider was called.
      if (row && !(row.state === "failed" && row.errorCode === "NOT_SENT")) return row;
    }
    return null;
  }

  async function linkedMessage(delivery) {
    // An email or notice sent after a refused text is not described by that text.
    if (!MESSAGE_CHANNELS.includes(delivery.channel)) return null;
    if (delivery.smsMessageId) return d.model.smsMessage.findByPk(delivery.smsMessageId);
    return findMessageByDeliveryId(delivery.id);
  }

  async function ensureLinked(delivery) {
    if (delivery.smsMessageId) return delivery;
    const message = await findMessageByDeliveryId(delivery.id);
    if (message) {
      await updateDelivery(delivery.id, { smsMessageId: message.id });
      delivery.smsMessageId = message.id;
    }
    return delivery;
  }

  // ─── Reservation ─────────────────────────────────────────────────

  function updateDelivery(id, values, whereExtra = {}) {
    return deliveryModel().update(values, { where: { id, ...whereExtra } });
  }
  const setState = (id, state, extra = {}) => updateDelivery(id, { state, ...extra });

  async function reserveDelivery(schedule, channel, now) {
    const values = {
      labId: labIdOf(schedule), scheduleId: schedule.id,
      bookingGeneration: schedule.BookingGeneration ?? 0,
      appointmentTime: schedule.AppointmentTime, channel,
      state: "reserved", reservedAt: now,
    };
    try {
      const created = await deliveryModel().create(values);
      return { delivery: created, continued: false, kind: "new" };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    const existing = await deliveryModel().findOne({
      where: {
        labId: values.labId, scheduleId: values.scheduleId,
        bookingGeneration: values.bookingGeneration, appointmentTime: values.appointmentTime,
      },
    });
    if (!existing) return null;
    if (existing.state === "failed" && !existing.emailSendId && !existing.fallbackChannel) {
      // A message may have been handed over even when smsMessageId was never
      // linked. Only a failed row with no message at all may be retried.
      const handedOver = await findMessageByDeliveryId(existing.id);
      if (existing.smsMessageId || handedOver) {
        if (!existing.smsMessageId && handedOver) await updateDelivery(existing.id, { smsMessageId: handedOver.id });
        return null;
      }
      const [count] = await updateDelivery(existing.id, { state: "reserved", reservedAt: now }, {
        state: "failed", smsMessageId: null, emailSendId: null, fallbackChannel: null,
      });
      if (!count) return null;
      return { delivery: existing, continued: true, kind: "failed" };
    }
    if (existing.state === "reserved" && existing.reservedAt &&
        +now - +new Date(existing.reservedAt) > STALE_RESERVED_MS) {
      await ensureLinked(existing);
      const [count] = await updateDelivery(existing.id, { reservedAt: now }, {
        state: "reserved", reservedAt: { [Op.lt]: new Date(+now - STALE_RESERVED_MS) },
      });
      if (!count) return null;
      return { delivery: existing, continued: true, kind: "stale-reserved" };
    }
    return null;
  }

  async function markReminded(schedule) {
    await d.model.schedule.update(
      { Reminded: 1 },
      { where: { id: schedule.id, BookingGeneration: schedule.BookingGeneration,
        AppointmentTime: schedule.AppointmentTime, Status: "Confirmed", Completed: 0 }, silent: true }
    );
  }

  // Bookkeeping after a send is not a send failure: the delivery state is
  // saved first by the caller, and these failures are only warned about.
  async function markRemindedQuietly(schedule) {
    try { await markReminded(schedule); }
    catch (error) { console.warn("Reminder bookkeeping failed for schedule", schedule.id, error.code || error.name); }
  }
  async function remindFromDeliveryQuietly(delivery) {
    try {
      await d.model.schedule.update(
        { Reminded: 1 },
        { where: { id: delivery.scheduleId, BookingGeneration: delivery.bookingGeneration,
          AppointmentTime: delivery.appointmentTime, Status: "Confirmed", Completed: 0 }, silent: true }
      );
    } catch (error) { console.warn("Reminder bookkeeping failed for schedule", delivery.scheduleId, error.code || error.name); }
  }
  async function logQuietly(kind, schedule) {
    try { await logSent(kind, schedule); }
    catch (error) { console.warn("Reminder log failed for schedule", schedule.id, error.code || error.name); }
  }
  const bookkeepingQuietly = async (schedule) => { await markRemindedQuietly(schedule); await logQuietly("Auto reminder sent", schedule); };

  async function logSent(kind, schedule) {
    await d.log.createLog(kind, {
      Name: "", Email: "", LabName: labOf(schedule)?.LabName || "",
    }, kind === "Manual reminder"
      ? "An email about reminding participants is sent to " + (labOf(schedule)?.Email || "")
      : "Reminder is sent for schedule " + schedule.id);
  }

  // ─── Channel sends ───────────────────────────────────────────────

  // Returns 'accepted' | 'uncertain' | 'skipped'; other errors are thrown
  // after the caller marks the delivery failed, so a later run may retry.
  async function sendEmailReminder(schedule, timeZone, now) {
    if (!emailUsable(schedule)) return "skipped";
    const labels = ["Reminder-email"];
    for (const appointment of schedule.Appointments || []) labels.push(appointment.Study.dataValues.StudyName);
    const lab = labOf(schedule);
    const delivery = {};
    let context;
    try {
      const opening = await d.opening.openingForFamilyReminder(schedule, timeZone, delivery);
      // Generating the opening can take time. Recheck before handing off the email.
      const current = await reloadBooking(schedule, now);
      if (!current || !emailUsable(current) || current.Family.Email !== schedule.Family.Email ||
          await staffAlreadyReminded(current)) return "skipped";
      schedule = current;
      const emailContent = d.templates.buildFamilyReminderBody(schedule, timeZone, { opening });
      context = await d.scheduleEmail.automatedContext({
        labId: lab.id, scheduleId: schedule.id, expectedTime: schedule.AppointmentTime,
        expectedGeneration: schedule.BookingGeneration, presentation: emailContent.presentation,
        appointmentIds: (schedule.Appointments || []).map((appointment) => appointment.id),
      });
      if (!context) return "skipped";
      try {
        await d.emailUtil.sendLabEmail(d.emailUtil.getLabOAuth2Client(lab.id), {
          afterAccept: opening ? delivery.reservation?.afterAccept : undefined,
          to: emailContent.to, from: emailContent.from, subject: emailContent.subject,
          htmlBody: emailContent.body, lab, labelNames: labels,
          tracking: {
            appointmentIds: (schedule.Appointments || []).map((appointment) => appointment.id),
            reminderTime: schedule.AppointmentTime, bookingGeneration: schedule.BookingGeneration,
          },
          conversation: d.scheduleEmail.conversationFor({
            context, to: emailContent.to, subject: emailContent.subject, adoptSubject: true,
            expectedRecipient: { familyId: schedule.FK_Family, email: schedule.Family.Email },
          }),
        });
      } catch (error) {
        if (EMAIL_UNCERTAIN_CODES.includes(error.code)) return "uncertain";
        if (EMAIL_SKIPPED_CODES.includes(error.code)) return "skipped";
        throw error;
      }
    } finally {
      await delivery.reservation?.release().catch(() => console.warn("Opening reservation will expire automatically"));
    }
    return "accepted";
  }

  async function sendStaffNotice(schedule, timeZone, kind, now) {
    const emailContent = d.templates.buildManualReminderBody(schedule, timeZone, { kind, now });
    await d.emailUtil.sendAdminEmail({
      to: emailContent.to, subject: emailContent.subject, htmlBody: emailContent.body,
      lab: labOf(schedule),
      layout: { category: "Staff reminder", reason: "Please contact this family by phone to remind them about their appointment." },
    });
  }

  // Returns { outcome, messageId }; pre-dispatch refusals are thrown with
  // preDispatch set by sms/send.js, and the caller tries the next candidate.
  async function sendMessageReminder(schedule, delivery, channel, now) {
    const result = await d.smsSend.sendAutomatedReminder({
      labId: labIdOf(schedule), scheduleId: schedule.id,
      appointmentIds: (schedule.Appointments || []).map((appointment) => appointment.id),
      channel: channel === "whatsapp" ? "whatsapp" : "sms",
      deliveryId: delivery.id, expectedTime: schedule.AppointmentTime, expectedFamilyId: schedule.FK_Family, bookingGeneration: schedule.BookingGeneration, now,
    });
    if (result?.id != null) await updateDelivery(delivery.id, { smsMessageId: result.id });
    if (ACCEPTED_MESSAGE_STATES.includes(result?.state)) {
      return { outcome: "accepted", messageId: result.id };
    }
    if (result?.state === "failed" || result?.state === "undelivered") return { outcome: result.state, messageId: result.id };
    if (result?.state === "uncertain") return { outcome: "uncertain", messageId: result.id };
    return { outcome: "inflight", messageId: result.id };
  }

  // ─── Fallback ────────────────────────────────────────────────────

  async function executeFallback(delivery, schedule, fallbackChannel, reason, now) {
    const timeZone = await d.timezone.getEffectiveTimezone(labIdOf(schedule));
    if (await staffAlreadyReminded(schedule)) { await setState(delivery.id, "skipped"); return "skipped"; }
    if (fallbackChannel === "email") {
      let outcome;
      try { outcome = await sendEmailReminder(schedule, timeZone, now); }
      catch (error) { await setState(delivery.id, "failed", { reservedAt: now }); throw error; }
      if (outcome === "accepted") {
        await setState(delivery.id, "completed", { completedAt: now });
        await bookkeepingQuietly(schedule);
        return "completed";
      }
      if (outcome === "uncertain") { await setState(delivery.id, "uncertain", { reservedAt: now }); return "uncertain"; }
      await setState(delivery.id, "skipped");
      return "skipped";
    }
    try { await sendStaffNotice(schedule, timeZone, "message-failed", now); }
    catch (error) { await setState(delivery.id, "failed", { reservedAt: now }); throw error; }
    await setState(delivery.id, "completed", { completedAt: now });
    await logQuietly("Manual reminder", schedule);
    return "completed";
  }

  async function fallbackFor(delivery, schedule, reason, now) {
    await ensureLinked(delivery);
    const fresh = await reloadBooking(schedule, now);
    if (!fresh || await staffAlreadyReminded(fresh)) { await setState(delivery.id, "skipped"); return "skipped"; }
    const fallbackChannel = emailUsable(fresh) && delivery.channel !== "email" ? "email" : "staff-notice";
    const [count] = await deliveryModel().update(
      { fallbackChannel, fallbackReason: reason, state: "failed", reservedAt: now },
      { where: { id: delivery.id, fallbackChannel: null } }
    );
    if (!count) return "already-claimed";
    return executeFallback(delivery, fresh, fallbackChannel, reason, now);
  }

  // Finish a fallback claimed earlier. Only the run whose conditional
  // UPDATE wins (reservedAt older than 10 minutes) sends it, so a failed
  // fallback retries at most every 10 minutes and never twice at once.
  async function claimFallbackExecution(delivery, now) {
    const [count] = await updateDelivery(delivery.id, { reservedAt: now }, {
      fallbackChannel: delivery.fallbackChannel, state: delivery.state,
      reservedAt: { [Op.lt]: new Date(+now - STALE_RESERVED_MS) },
    });
    return Boolean(count);
  }

  // ─── Primary delivery ────────────────────────────────────────────

  async function deliverReminder(schedule, now = new Date()) {
    if (hasChildMismatch(schedule)) {
      console.warn("Family reminder skipped due to a child ownership mismatch for schedule", schedule.id);
    }
    if (!sharedCheck(schedule, now)) return { status: "skipped", reason: "shared-check" };
    if (await staffAlreadyReminded(schedule)) return { status: "skipped", reason: "staff-reminder" };
    const chosen = await chooseChannel(schedule);
    let candidates = await buildCandidates(schedule, chosen, now);
    if (!candidates.length) return { status: "skipped", reason: "no-candidate" };
    const reserved = await reserveDelivery(schedule, candidates[0], now);
    if (!reserved) return { status: "skipped", reason: "reserved" };
    const delivery = reserved.delivery;
    if (reserved.kind === "stale-reserved" && delivery.channel) {
      // Keep the channel the interrupted attempt was using; its operation
      // key makes a repeat safe. Only a known-not-sent attempt moves on.
      candidates = [delivery.channel, ...candidates.filter((candidate) => candidate !== delivery.channel)];
    }
    // Reload after the reservation: a NoMoreContact, cancellation or move
    // set while the job was running must stop this send, and the email body
    // must be built from the fresh record.
    let fresh = await reloadBooking(schedule, now);
    if (!fresh) { await setState(delivery.id, "skipped"); return { status: "skipped", reason: "booking-changed" }; }
    for (const candidate of candidates) {
      if (await staffAlreadyReminded(fresh)) {
        await setState(delivery.id, "skipped");
        return { status: "skipped", reason: "staff-reminder" };
      }
      if (delivery.channel !== candidate) {
        await updateDelivery(delivery.id, { channel: candidate });
        delivery.channel = candidate;
      }
      if (candidate === "staff-notice") {
        const current = await reloadBooking(fresh, now);
        if (!current) { await setState(delivery.id, "skipped"); return { status: "skipped", reason: "booking-changed" }; }
        const timeZone = await d.timezone.getEffectiveTimezone(labIdOf(current));
        try { await sendStaffNotice(current, timeZone, current.Family.Email ? "unavailable" : "no-email", now); }
        catch (error) { await setState(delivery.id, "failed"); throw error; }
        await setState(delivery.id, "completed", { completedAt: now, channel: "staff-notice" });
        await logQuietly("Manual reminder", current);
        return { status: "completed" };
      }
      if (candidate === "email") {
        if (!emailUsable(fresh)) continue;
        const timeZone = await d.timezone.getEffectiveTimezone(labIdOf(fresh));
        let outcome;
        try { outcome = await sendEmailReminder(fresh, timeZone, now); }
        catch (error) { await setState(delivery.id, "failed"); throw error; }
        if (outcome === "accepted") {
          await setState(delivery.id, "accepted");
          await bookkeepingQuietly(fresh);
          return { status: "accepted" };
        }
        if (outcome === "uncertain") { await setState(delivery.id, "uncertain"); return { status: "uncertain" }; }
        await setState(delivery.id, "skipped");
        return { status: "skipped", reason: "email-skipped" };
      }
      try {
        const result = await sendMessageReminder(fresh, delivery, candidate, now);
        if (result.outcome === "accepted") {
          await setState(delivery.id, "accepted");
          await bookkeepingQuietly(fresh);
          return { status: "accepted" };
        }
        if (result.outcome === "uncertain") { await setState(delivery.id, "uncertain"); return { status: "uncertain" }; }
        if (result.outcome === "inflight") return { status: "reserved" };
        await setState(delivery.id, "failed");
        return { status: "fallback", fallback: await fallbackFor(delivery, fresh, result.outcome === "undelivered" ? "undelivered" : "provider-refusal", now) };
      } catch (error) {
        if (error?.preDispatch) {
          fresh = await reloadBooking(schedule, now);
          if (!fresh || error.code === "BOOKING_CHANGED") {
            await setState(delivery.id, "skipped");
            return { status: "skipped", reason: "booking-changed" };
          }
          continue;
        }
        if (error?.uncertain) {
          if (error.smsMessageId != null) await updateDelivery(delivery.id, { smsMessageId: error.smsMessageId });
          await setState(delivery.id, "uncertain");
          return { status: "uncertain" };
        }
        await setState(delivery.id, "failed");
        throw error;
      }
    }
    // Every candidate was refused before anything was handed over.
    await setState(delivery.id, "failed");
    return { status: "failed" };
  }

  async function processFamilyReminders(schedules) {
    const errors = [];
    const outcomes = {};
    for (const schedule of schedules || []) {
      try {
        const { status, fallback } = await deliverReminder(schedule, new Date());
        const outcome = fallback ? `fallback-${fallback}` : status;
        outcomes[outcome] = (outcomes[outcome] || 0) + 1;
      }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, `${errors.length} family reminder(s) failed.`);
    return { count: (schedules || []).length, outcomes };
  }

  // ─── Follow-up ───────────────────────────────────────────────────

  function emailOperationKey(delivery) {
    return `reminder:${delivery.scheduleId}:${delivery.labId}:${delivery.bookingGeneration}:appointment`;
  }

  async function resolveUncertainEmail(delivery, schedule, now) {
    const message = await d.model.scheduleEmailMessage.findOne({ where: { operationKey: emailOperationKey(delivery) } });
    if (message) {
      if (message.state === "sent") {
        await setState(delivery.id, delivery.fallbackChannel === "email" ? "completed" : "accepted",
          { ...(delivery.fallbackChannel === "email" ? { completedAt: now } : {}) });
        await remindFromDeliveryQuietly(delivery);
      } else if (message.state === "failed") {
        await setState(delivery.id, "failed", { reservedAt: now });
      }
      return;
    }
    // Nothing was recorded for this reminder (for example CONVERSATION_BUSY
    // while another email was in progress). Retry the email path at most
    // every 10 minutes; begin() prevents a second send.
    if (delivery.reservedAt && +now - +new Date(delivery.reservedAt) <= STALE_RESERVED_MS) return;
    const fresh = await reloadBooking(schedule, now);
    if (!fresh) { await setState(delivery.id, "skipped"); return; }
    const timeZone = await d.timezone.getEffectiveTimezone(labIdOf(fresh));
    let outcome;
    try { outcome = await sendEmailReminder(fresh, timeZone, now); }
    catch (error) { await setState(delivery.id, "uncertain", { reservedAt: now }); throw error; }
    if (outcome === "accepted") {
      await setState(delivery.id, delivery.fallbackChannel === "email" ? "completed" : "accepted",
        { reservedAt: now, ...(delivery.fallbackChannel === "email" ? { completedAt: now } : {}) });
      await bookkeepingQuietly(fresh);
    } else if (outcome === "uncertain") {
      await setState(delivery.id, "uncertain", { reservedAt: now });
    } else {
      await setState(delivery.id, "skipped");
    }
  }

  async function handleFollowUpDelivery(delivery, now) {
    // A moved or re-booked visit is a different booking. Every state is
    // checked against the row first, and the follow-up never reserves a
    // new row for it.
    const schedule = await loadScheduleById(delivery.scheduleId);
    if (!schedule || labIdOf(schedule) !== Number(delivery.labId) || !sameTime(schedule.AppointmentTime, delivery.appointmentTime) ||
        Number(schedule.BookingGeneration) !== Number(delivery.bookingGeneration)) {
      await setState(delivery.id, "skipped");
      return;
    }
    const original = await linkedMessage(delivery);
    if (original?.familyId != null && Number(original.familyId) !== Number(schedule.FK_Family)) {
      await setState(delivery.id, "skipped");
      return;
    }
    if (delivery.fallbackChannel && (delivery.state === "failed" || delivery.state === "accepted")) {
      // The claim that created the fallback set reservedAt=now. Only a
      // stale claim may be finished here, by its own conditional UPDATE.
      if (!delivery.reservedAt || +now - +new Date(delivery.reservedAt) <= STALE_RESERVED_MS) return;
      if (!await claimFallbackExecution(delivery, now)) return;
      const fresh = await reloadBooking(schedule, now);
      if (!fresh) { await setState(delivery.id, "skipped"); return; }
      await executeFallback(delivery, fresh, delivery.fallbackChannel, delivery.fallbackReason || "fallback", now);
      return;
    }
    if (delivery.state === "accepted") {
      const message = original;
      if (!message) return;
      if (message.state === "delivered") {
        await setState(delivery.id, "completed", { completedAt: now });
        await remindFromDeliveryQuietly(delivery);
        return;
      }
      if (message.state === "failed" || message.state === "undelivered") {
        await fallbackFor(delivery, schedule, message.state, now);
        return;
      }
      if (message.state === "uncertain") { await setState(delivery.id, "uncertain"); return; }
      if (ACCEPTED_MESSAGE_STATES.includes(message.state)) await remindFromDeliveryQuietly(delivery);
      return;
    }
    if (delivery.state === "failed" && !delivery.fallbackChannel) {
      // A crash between marking failed and claiming the fallback leaves the
      // linked message failed or undelivered with no fallback claimed.
      const message = original;
      if (!message) return;
      if (message.state === "failed" || message.state === "undelivered") {
        await fallbackFor(delivery, schedule, message.state, now);
        return;
      }
      if (ACCEPTED_MESSAGE_STATES.includes(message.state)) {
        await setState(delivery.id, "accepted");
        await remindFromDeliveryQuietly(delivery);
        return;
      }
      if (message.state === "uncertain") await setState(delivery.id, "uncertain");
      return;
    }
    if (delivery.state === "uncertain") {
      // An email fallback is resolved from the email, never from the
      // message that was refused first.
      if (delivery.fallbackChannel === "email") {
        await resolveUncertainEmail(delivery, schedule, now);
        return;
      }
      const message = original;
      if (message) {
        if (ACCEPTED_MESSAGE_STATES.includes(message.state)) {
          await setState(delivery.id, "accepted");
          await remindFromDeliveryQuietly(delivery);
        } else if (message.state === "failed" || message.state === "undelivered") {
          await fallbackFor(delivery, schedule, message.state, now);
        }
        return;
      }
      if (delivery.channel === "email") await resolveUncertainEmail(delivery, schedule, now);
      return;
    }
    if (delivery.state === "reserved" && delivery.reservedAt &&
        +now - +new Date(delivery.reservedAt) > STALE_RESERVED_MS) {
      await deliverReminder(schedule, now);
    }
  }

  let running = null;
  async function runFollowUpOnce(now = new Date()) {
    const rows = await deliveryModel().findAll({
      where: {
        appointmentTime: { [Op.gt]: now },
        state: { [Op.in]: ["accepted", "uncertain", "reserved", "failed"] },
      },
      order: [["appointmentTime", "ASC"]],
    });
    for (const delivery of rows || []) {
      try { await handleFollowUpDelivery(delivery, now); }
      catch (error) { console.warn("Reminder follow-up row failed:", delivery?.id, error.code || error.name); }
    }
  }
  function reminderFollowUp(now = new Date()) {
    running ||= runFollowUpOnce(now).finally(() => { running = null; });
    return running;
  }

  return {
    messageRemindersEnabled, chooseChannel, buildCandidates, sharedCheck,
    staffAlreadyReminded, reserveDelivery, deliverReminder, processFamilyReminders,
    fallbackFor, executeFallback, handleFollowUpDelivery, reminderFollowUp,
    sendEmailReminder, sendStaffNotice, sendMessageReminder, emailUsable,
  };
}

const defaultService = createReminderDelivery();
module.exports = {
  createReminderDelivery,
  messageRemindersEnabled,
  ...defaultService,
};
