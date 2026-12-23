const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");
const { messageOptions } = require("../services/emailMessageService");
const { prepareEmail } = require("../services/emailBrandingService");
const { sendLabEmail, getLabOAuth2Client } = require("../utils/emailUtil");
const { fillOfferMarker } = require("../services/timeOfferEmail");
const scheduleEmail = require("../services/scheduleEmailService");

// Participation emails are validated against one schedule before anything is rendered or sent.
const contextFor = (content, lab) => scheduleEmail.loadContext({
  requireSelection: true, labId: lab.id, scheduleId: content.scheduleId, appointmentIds: content.appointmentIds, emailType: content.emailType,
});
// Emails whose replies DRDB tracks when the lab has tracking enabled (unchanged from before schedule history).
const TRACKED_TYPES = ["Confirmation", "ScheduleUpdate", "Reminder"];
const failure = (res, error) => res.status(error.status || 500).json({
  error: error.message,
  code: error instanceof scheduleEmail.ScheduleEmailError || error.code === "EMAIL_ACCEPTANCE_UNCERTAIN" ? error.code : undefined,
});

const offerChanged = res => res.status(409).json({ code: "OFFER_CHANGED",
  error: "The offer changed or a time has passed. Review the offered times before sending." });

// The browser sends only an offer ID and a placeholder; the links, times and
// deadline always come from the saved offer.
async function offerEmailBody(offer, { appointmentIds, body }, scheduleId) {
  if (!Array.isArray(appointmentIds) || !appointmentIds.length) return null;
  const html = fillOfferMarker(body, offer);
  // The offer must belong to the same schedule as the email, not just the same family.
  if (!html || Number(offer.ActiveScheduleId) !== Number(scheduleId)) return null;
  const count = await model.appointment.count({
    where: { id: appointmentIds, FK_Schedule: offer.ActiveScheduleId },
  });
  return count === new Set(appointmentIds).size ? html : null;
}

exports.send = asyncHandler(async (req, res) => {
  const emailContent = { ...req.body };

  try {
    const lab = await model.lab.findByPk(emailContent.lab);
    if (!lab) return res.status(404).json({ error: "Lab not found" });
    const context = await contextFor(emailContent, lab);
    // The preview's token proves the booking, offer and conversation are still what staff reviewed.
    const restart = emailContent.restartConversation === true;
    const offerId = Number(emailContent.timeOfferId) || 0;
    const offer = await scheduleEmail.readOffer(lab.id, offerId);
    const delivery = {
      context, token: emailContent.conversationToken, operationId: emailContent.operationId, actorId: req.userData?.id,
      to: emailContent.to, cc: emailContent.cc, bcc: emailContent.bcc, body: emailContent.body,
      subject: emailContent.subject, restart, offerId,
    };
    const replay = await scheduleEmail.assertFresh({ ...delivery, offer });
    if (replay?.alreadySent) return res.status(200).send({ data: replay.alreadySent });
    if (emailContent.timeOfferId) {
      emailContent.body = await offerEmailBody(offer, { ...emailContent, appointmentIds: context.appointmentIds }, context.schedule.id);
      if (!emailContent.body) return offerChanged(res);
    }
    if (emailContent.appointment && context.schedule.AppointmentTime) {
      const { normalizeAppointmentTime } = require("../utils/dateTime");
      const zone = context.presentation?.timeZone || await require("../services/timezoneService").getEffectiveTimezone(lab.id);
      const draftTime = normalizeAppointmentTime(emailContent.appointment.time, zone);
      if (+draftTime !== +new Date(context.schedule.AppointmentTime)) {
        return res.status(409).json({ code: "PREVIEW_STALE", error: "The appointment time changed. Rebuild and preview the draft." });
      }
    }
    const options = await messageOptions(emailContent, lab, context);
    const tracked = Boolean(emailContent.timeOfferId) || TRACKED_TYPES.includes(emailContent.emailType);
    const openings = require("../services/emailOpeningService");
    // Remember a personal opening once the family has actually been sent it.
    const { reservation, conflict } = emailContent.emailType === "Introduction" && emailContent.personalOpening === true
      ? await openings.claimInvitationOpening(context, await labTimezone(lab.id)) : {};
    if (conflict && emailContent.confirmOpeningConflict !== true) {
      return res.status(409).json({
        code: "OPENING_CONFLICT",
        error: "This greeting may already have been sent or could not be reserved. Send it anyway? Cancel to review or remove it.",
      });
    }
    const result = await sendLabEmail(req.oAuth2Client, {
      afterAccept: reservation?.afterAccept,
      to: emailContent.to,
      from: `${lab.LabName} <${lab.Email}>`,
      lab,
      cc: emailContent.cc,
      bcc: emailContent.bcc,
      subject: emailContent.subject,
      htmlBody: emailContent.body,
      labelNames: emailContent.labelNames,
      // Reply tracking keeps its existing opt-in: offers and appointment emails only.
      tracking: { timeOfferId: emailContent.timeOfferId, appointmentIds: tracked ? context.appointmentIds : undefined, actorId: req.userData?.id },
      // Preview and delivery share one presentation, so the family sees what staff reviewed.
      layout: layoutOf(options),
      conversation: scheduleEmail.conversationFor(delivery),
    }).finally(() => reservation?.release().catch(() => console.warn("Opening reservation will expire automatically")));

    res.status(200).send({ data: result.data });
  } catch (error) {
    console.error("Gmail send error:", error);
    failure(res, error);
  }
});

const labTimezone = labId => require("../services/timezoneService").getEffectiveTimezone(labId);

// The personal line a new study invitation starts with; "" when none applies.
exports.invitationOpening = asyncHandler(async (req, res) => {
  const lab = await model.lab.findByPk(req.body.lab);
  if (!lab) return res.status(404).json({ error: "Lab not found" });
  try {
    await scheduleEmail.authorizeRequester(req.userData, lab.id);
    const context = await contextFor({ ...req.body, emailType: "Introduction" }, lab);
    const { openingForInvitation } = require("../services/emailOpeningService");
    res.json({ opening: await openingForInvitation(context, await labTimezone(lab.id)) });
  } catch (error) {
    failure(res, error);
  }
});

const layoutOf = ({ progress, title, preheader, category, details }) => ({
  ...(progress && { progress }), ...(title && { title }), ...(preheader && { preheader }), ...(category && { category }), ...(details && { details }),
});

// What sending now would do to the schedule's conversations. No rendering, no Gmail access.
const conversationInfo = (content, context, offer) => scheduleEmail.describeConversation({
  offer,
  context, to: content.to, cc: content.cc, bcc: content.bcc, subject: content.subject,
  restart: content.restartConversation === true, offerId: Number(content.timeOfferId) || 0,
});

exports.conversation = asyncHandler(async (req, res) => {
  const lab = await model.lab.findByPk(req.body.lab);
  if (!lab) return res.status(404).json({ error: "Lab not found" });
  try {
    await scheduleEmail.authorizeRequester(req.userData, lab.id);
    const context = await contextFor(req.body, lab);
    res.json(await conversationInfo(req.body, context));
  } catch (error) {
    failure(res, error);
  }
});

// Same renderer and database identity as the send path; no Google access required.
exports.preview = asyncHandler(async (req, res) => {
  const lab = await model.lab.findByPk(req.body.lab);
  if (!lab) return res.status(404).json({ error: "Lab not found" });
  const content = { ...req.body };
  try {
    await scheduleEmail.authorizeRequester(req.userData, lab.id);
    const context = await contextFor(content, lab);
    const offer = await scheduleEmail.readOffer(lab.id, content.timeOfferId);
    if (content.timeOfferId) {
      content.body = await offerEmailBody(offer, { ...content, appointmentIds: context.appointmentIds }, context.schedule.id);
      if (!content.body) return offerChanged(res);
    }
    const conversation = await conversationInfo(content, context, offer);
    await renderPreview(res, { ...content, subject: conversation.subject ?? content.subject }, lab, conversation, context);
  } catch (error) {
    failure(res, error);
  }
});

async function renderPreview(res, content, lab, conversation, context) {
  const options = await messageOptions(content, lab, context);
  const { htmlBody } = await prepareEmail(options, { preview: true });
  res.json({ htmlBody, warning: options.warning, appointmentIncluded: Boolean(options.details?.length), ...(conversation ? { conversation } : {}) });
}

// Study settings render sample data only. Never resolve participation or offer links here.
exports.previewTemplate = asyncHandler(async (req, res) => {
  try {
    const lab = await model.lab.findByPk(req.body.lab);
    if (!lab) return res.status(404).json({ error: "Lab not found" });
    const { subject, body, appointment } = req.body;
    await renderPreview(res, { subject, body, appointment }, lab);
  } catch (error) {
    failure(res, error);
  }
});

// Test sends use only the explicitly entered recipient, never participant routing.
exports.authorizeTest = asyncHandler(async (req, res, next) => {
  const requester = await model.personnel.findOne({ where: { id: req.userData.id } });
  if (!requester || requester.Retired || requester.Active === false || requester.Active === 0 || (requester.Role !== "Admin" && Number(requester.FK_Lab) !== Number(req.body.lab))) {
    return res.status(403).json({ message: "You can only send emails for your own lab." });
  }
  next();
});

exports.sendTest = asyncHandler(async (req, res) => {
  const lab = await model.lab.findByPk(req.body.lab);
  if (!lab) return res.status(404).json({ message: "Lab not found." });
  if (!lab.Email) return res.status(400).json({ message: "Connect the lab’s Google email account in Settings before sending a test." });
  const options = await messageOptions(req.body, lab);
  try {
    const oAuth2Client = getLabOAuth2Client(lab.id);
    await sendLabEmail(oAuth2Client, {
      to: req.body.to,
      from: `${lab.LabName} <${lab.Email}>`,
      lab,
      subject: "[TEST] " + req.body.subject,
      htmlBody: req.body.body,
      layout: { title: req.body.subject, ...(options.details ? { details: options.details } : {}) },
    });
    res.json({ message: "Test email sent." });
  } catch (error) {
    console.error("Test email send failed:", error.message);
    const message = error.code === "ENOENT"
      ? "Connect the lab’s Google email account in Settings before sending a test."
      : "Unable to send the test email. Check the lab’s Google email connection in Settings and try again.";
    // Google connection failures must not invalidate the user's DRDB login.
    res.status(502).json({ message });
  }
});

exports.reminderTestOptions = asyncHandler(async (req, res) => {
  const { REMINDER_SAMPLES } = require('../services/reminderPreviewService');
  const studies = await model.study.findAll({ where: { FK_Lab: req.body.lab }, attributes: ['id', 'StudyName'], order: [['StudyName', 'ASC']] });
  res.json({ types: REMINDER_SAMPLES, studies, openingScenarios: require('../services/emailOpeningService').PREVIEW_SCENARIOS });
});

async function reminderSample(req) {
  const lab = await model.lab.findByPk(req.body.lab);
  if (!lab) { const error = new Error('Lab not found.'); error.status = 404; throw error; }
  let study;
  if (req.body.studyId) {
    study = await model.study.findOne({ where: { id: req.body.studyId, FK_Lab: lab.id }, attributes: ['StudyName', 'ReminderTemplate', 'Description', 'IntroductionEmailSubject', 'StudyType'], raw: true });
    if (!study) { const error = new Error('Study not found for this lab.'); error.status = 404; throw error; }
  }
  const { getEffectiveTimezone } = require('../services/timezoneService');
  const { buildReminderSample } = require('../services/reminderPreviewService');
  const timeZone = await getEffectiveTimezone(lab.id);
  const audience = req.body.type.startsWith('family-') ? 'family' : req.body.type === 'invitation' ? 'invitation' : req.body.type === 'experimenter' ? 'student' : null;
  const { opening, enabled } = audience
    ? await require('../services/emailOpeningService').previewOpening({ audience, scenario: req.body.openingScenario, labId: lab.id, timeZone })
    : { opening: '', enabled: true };
  return { ...buildReminderSample({ type: req.body.type, lab, study, timeZone, opening }), openingsEnabled: enabled, hasOpening: Boolean(opening) };
}

exports.previewReminderTest = asyncHandler(async (req, res) => {
  const sample = await reminderSample(req);
  const { htmlBody } = await prepareEmail({ ...sample, ...sample.layout }, { preview: true });
  res.json({ htmlBody, subject: sample.subject, openingsEnabled: sample.openingsEnabled, hasOpening: sample.hasOpening });
});

exports.sendReminderTest = asyncHandler(async (req, res) => {
  const sample = await reminderSample(req);
  if (!sample.lab.Email) return res.status(400).json({ message: 'Connect the lab’s Google email account in Settings before sending a test.' });
  try {
    await sendLabEmail(getLabOAuth2Client(sample.lab.id), {
      ...sample, layout: { ...sample.layout, title: sample.subject },
      from: `${sample.lab.LabName} <${sample.lab.Email}>`,
      to: req.body.to, subject: '[TEST] ' + sample.subject,
    });
    res.json({ message: 'Test email sent.' });
  } catch (error) {
    console.error('Test reminder send failed:', error.message);
    res.status(502).json({ message: 'Unable to send the test email. Check the lab’s Google email connection in Settings.' });
  }
});
