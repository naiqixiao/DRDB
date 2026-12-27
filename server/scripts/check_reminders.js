#!/usr/bin/env node
// Shared automatic family reminder checks against a real MariaDB, with the
// fake Twilio and fake Meta, and a fake Gmail that still runs the real
// schedule-conversation hooks so the reminder email row is really written.
//   DB_NAME=DRDB_REMINDERS_TEST DB_HOST=... DB_USER=... DB_PASS=... node scripts/check_reminders.js
// Use an empty, disposable database. Its name must end in _TEST.
const assert = require("assert");
if (!/_TEST$/.test(process.env.DB_NAME || "")) { console.error("Set DB_NAME to a disposable database ending in _TEST."); process.exit(1); }
// Never the real services: drop real credentials first, then use dummy values only.
delete process.env.TWILIO_API_KEY; delete process.env.TWILIO_API_SECRET; delete process.env.WHATSAPP_ACCESS_TOKEN;
for (const key of Object.keys(process.env)) if (/^(GOOGLE|GMAIL)/i.test(key)) delete process.env[key];
Object.assign(process.env, {
  NODE_ENV: "test", TIMEZONE: "America/Toronto", SMS_ENABLED: "true", WHATSAPP_ENABLED: "true",
  MESSAGE_REMINDERS_ENABLED: "true",
  TWILIO_ACCOUNT_SID: "AC_test", TWILIO_AUTH_TOKEN: "test-token",
  SMS_PUBLIC_URL: "https://sms.example.org", SMS_TEST_NUMBERS: "4165550190",
  WHATSAPP_APP_SECRET: "test-secret", WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_PUBLIC_URL: "https://wa.example.org", WHATSAPP_TEST_NUMBERS: "4165550190",
});
const { randomUUID } = require("crypto");
const moment = require("moment-timezone");
const m = require("../api/models/DRDB");
const twilioClient = require("../api/services/sms/twilioClient");
const whatsappClient = require("../api/services/whatsapp/whatsappClient");
const fakeTwilio = require("../demo/fakeTwilio").createFakeTwilio();
const fakeWhatsApp = require("../demo/fakeWhatsApp").createFakeWhatsApp();
const { recordStatus } = require("../api/services/sms/delivery");
const { ingestInbound } = require("../api/services/sms/ingest");
const { saveRules } = require("../api/services/communication/enrollmentCoverage");
const reminderService = require("../api/services/reminderService");
const { createReminderDelivery } = require("../api/services/communication/reminderDelivery");

let n = 0;
const ok = name => console.log(`ok ${++n} ${name}`);
const id = () => randomUUID();
const noon = moment.tz("America/Toronto").hour(12).startOf("hour").toDate();
const tomorrow = moment(noon).add(1, "days").toDate();

// Count provider calls, but let the fakes answer.
const twilioCalls = [];
let twilioError = null; // Thrown once, after the call is counted.
twilioClient.installProvider({ ...fakeTwilio, sendMessage: async (message) => {
  twilioCalls.push(message);
  if (twilioError) { const error = twilioError; twilioError = null; throw error; }
  return fakeTwilio.sendMessage(message);
} });
const whatsappCalls = [];
whatsappClient.installProvider({ ...fakeWhatsApp, sendTemplate: async (message) => { whatsappCalls.push(message); return fakeWhatsApp.sendTemplate(message); } });

// A fake Gmail that runs the real conversation hooks: begin() reserves the
// ScheduleEmailMessage row (with the reminder operationKey) and accept()
// marks it sent, exactly as emailUtil.sendLabEmail does with a real client.
const sentEmails = [];
const sentAdmin = [];
let beforeEmailReservation;
let failNextEmailUncertain = false;
let failNextAdminEmail = false;
const fakeGmail = account => ({ users: {
  getProfile: async () => ({ data: { emailAddress: account } }),
  messages: { get: async ({ id: messageId }) => ({ data: { payload: { headers: [{ name: "Message-ID", value: `<${messageId}@fake.local>` }] } } }) },
} });
async function fakeSendLabEmail(_client, options) {
  if (beforeEmailReservation) await beforeEmailReservation();
  const account = String(options.lab?.Email || "lab@example.org").toLowerCase();
  const gmail = fakeGmail(account);
  if (options.conversation) {
    const plan = await options.conversation.begin({ account, gmail });
    if (plan.alreadySent) return { data: plan.alreadySent };
    sentEmails.push(options);
    if (failNextEmailUncertain) {
      failNextEmailUncertain = false;
      const error = new Error("Gmail did not confirm whether the email was accepted.");
      error.code = "EMAIL_ACCEPTANCE_UNCERTAIN";
      throw error;
    }
  }
  const data = { id: `fake-gmail-${id()}`, threadId: `fake-thread-${id()}`, internalDate: String(Date.now()) };
  if (options.conversation) await options.conversation.accept({ data, gmail, send: null });
  if (options.afterAccept) {
    try { await options.afterAccept({ data, account, send: null }); }
    catch (error) { console.warn("Fake afterAccept failed", error.code || error.name); }
  }
  return { data };
}
const fakeSendAdminEmail = async (options) => {
  if (failNextAdminEmail) { failNextAdminEmail = false; throw Object.assign(new Error("Admin mail refused."), { code: "ADMIN_MAIL_FAILED" }); }
  sentAdmin.push(options);
  return { data: { id: `fake-admin-${id()}` } };
};
const service = createReminderDelivery({
  emailUtil: { sendLabEmail: fakeSendLabEmail, sendAdminEmail: fakeSendAdminEmail, getLabOAuth2Client: labId => ({ labId }) },
});

(async () => {
  await m.schemaReady;
  for (let i = 0; i < 100 && !(await m.personnel.count()); i += 1) await new Promise(r => setTimeout(r, 200));
  const actor = await m.personnel.findOne();
  const labA = await m.lab.findOne();
  const labB = await m.lab.create({ LabName: "Lab B", PI: "B", Email: "b@example.org" });
  const senderOf = (labId, phoneNumber, displayName) =>
    m.smsSender.create({ labId, phoneNumber, displayName, visitLocation: "12 Main St", enabled: true, lastSyncAt: noon });
  const aSender = await senderOf(labA.id, "+14165550100", "Baby Lab, Test University");
  const bSender = await senderOf(labB.id, "+14165550200", "Child Lab, Test University");
  const waOf = labEmail => fakeWhatsApp.accounts.find(account => account.labEmail === labEmail);
  const waSenderOf = async (lab, labEmail) => {
    const account = waOf(labEmail);
    return m.whatsappSender.create({
      labId: lab.id, phoneNumberId: account.phoneNumberId, wabaId: account.wabaId, phoneNumber: account.phoneNumber,
      verifiedName: account.verifiedName, displayName: lab.id === labA.id ? "Baby Lab, Test University" : "Child Lab, Test University",
      visitLocation: "12 Main St", enabled: true, lastWebhookAt: noon,
    });
  };
  await waSenderOf(labA, "lab-a@example.org");
  await waSenderOf(labB, "lab-b@example.org");
  // Lab B has no chosen Reminder WhatsApp template, so its WhatsApp reminders are unusable.
  for (const [lab, labEmail] of [[labA, "lab-a@example.org"], [labB, "lab-b@example.org"]]) {
    const account = waOf(labEmail);
    for (const type of ["Confirmation", "ScheduleUpdate", "Reminder", "Reschedule", "cancelledReminder", "noShowReminder"]) {
      if (lab.id === labB.id && type === "Reminder") continue;
      const template = fakeWhatsApp.templateFor(account.wabaId, type);
      await m.whatsappTemplate.create({
        labId: lab.id, type, templateId: template.id, name: template.name, language: template.language,
        body: template.components.find(c => c.type === "BODY").text, footer: null,
        status: template.status, category: template.category, checkedAt: noon,
      });
    }
  }
  await saveRules([{ id: "all", form: "A", evidence: "x", approvedOn: "2026-01-01", labs: [labA.id, labB.id],
    purposes: ["scheduling", "replies", "reminders"], channels: ["sms", "whatsapp"], allFamilies: true }]);

  let next = 1000;
  const visit = async (lab, { phone, email, preferred, studyType = "Behavioural", reminderTemplate = "Please come for your visit tomorrow.", status = "Confirmed", when = tomorrow, noEmail = false, noMoreContact = false } = {}) => {
    const cell = phone || `416555${next++}`;
    const family = await m.family.create({
      NamePrimary: "Pat Test", CellPhone: cell, Email: noEmail ? null : (email || `pat${next}@ex.org`),
      PreferredChannel: preferred || "email", NoMoreContact: noMoreContact ? 1 : 0,
    });
    const study = await m.study.create({ StudyName: "Secret Study", Description: "d", PhoneScript: "", EmailTemplate: "", ReminderTemplate: reminderTemplate, FK_Lab: lab.id, FK_Personnel: actor.id, StudyType: studyType });
    const child = await m.child.create({ Name: "Robin Test", Sex: "F", DoB: "2025-01-01", FK_Family: family.id, IdWithinFamily: "a", Age: 700 });
    const schedule = await m.schedule.create({ Status: status, AppointmentTime: when, ScheduledBy: actor.id, FK_Family: family.id });
    const appointment = await m.appointment.create({ FK_Study: study.id, FK_Child: child.id, FK_Schedule: schedule.id, FK_Family: family.id });
    return { family, study, schedule, appointment, phone: `+1${family.CellPhone}` };
  };
  const load = scheduleId => reminderService.getReminderScheduleById(scheduleId);
  const deliver = async scheduleId => service.deliverReminder(await load(scheduleId), noon);
  const deliveryFor = scheduleId => m.reminderDelivery.findOne({ where: { scheduleId } });
  const emailRowFor = (scheduleId, labId) =>
    m.scheduleEmailMessage.findOne({ where: { operationKey: `reminder:${scheduleId}:${labId}:1:appointment` } });
  const seedTextHistory = async ({ labId, scheduleId, channel = "sms", generation = 1, at = moment(noon).subtract(2, "days").toDate(), senderId }) =>
    m.smsMessage.create({
      senderId, labId, channel, direction: "out", type: "Confirmation", state: "accepted", acceptedAt: at,
      scheduleId, bookingGeneration: generation, body: "See you tomorrow.", segments: 1,
      fromNumber: channel === "whatsapp" ? "+14165550100" : "+14165550100", toNumber: "+14165550000",
      reference: `hist-${id()}`, operationKey: `hist-${id()}`,
    });
  const seedEmailHistory = async ({ scheduleId, labId, sentAt, generation = 1 }) => {
    const thread = await m.scheduleEmailThread.create({
      FK_Schedule: scheduleId, labId, purpose: "appointment", bookingGeneration: generation, sequence: 1,
      account: "lab-a@example.org", recipients: "pat@ex.org", subject: "Your visit", state: "open",
    });
    return m.scheduleEmailMessage.create({
      FK_Schedule: scheduleId, threadRowId: thread.id, labId, account: "lab-a@example.org", emailType: "Confirmation",
      direction: "out", state: "sent", sentAt, subject: "Your visit", operationKey: `hist-email-${id()}`, reference: `<${id()}@example.org>`,
    });
  };

  // Email: preference, one real conversation row, Reminded set.
  const v1 = await visit(labA, { preferred: "email" });
  const r1 = await deliver(v1.schedule.id);
  assert.equal(r1.status, "accepted");
  assert.equal(sentEmails.length, 1); assert.equal(twilioCalls.length, 0);
  const d1 = await deliveryFor(v1.schedule.id);
  assert(d1 && d1.channel === "email" && d1.state === "accepted");
  const emailRow1 = await emailRowFor(v1.schedule.id, labA.id);
  assert(emailRow1 && emailRow1.state === "sent" && emailRow1.emailType === "Reminder");
  await v1.schedule.reload(); assert.equal(v1.schedule.Reminded, 1);
  ok("email reminder goes by email and writes one sent conversation row");

  // A second run for the same booking sends nothing again.
  const before2 = { emails: sentEmails.length, texts: twilioCalls.length, rows: await m.reminderDelivery.count({ where: { scheduleId: v1.schedule.id } }) };
  const r2 = await deliver(v1.schedule.id);
  assert.equal(r2.status, "skipped");
  assert.equal(sentEmails.length, before2.emails); assert.equal(twilioCalls.length, before2.texts);
  assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v1.schedule.id } }), before2.rows);
  ok("a second run for the same booking sends nothing again");

  // Text: a previous accepted text beats the email preference.
  const v3 = await visit(labA, { preferred: "email" });
  await seedTextHistory({ labId: labA.id, scheduleId: v3.schedule.id, senderId: aSender.id });
  const r3 = await deliver(v3.schedule.id);
  assert.equal(r3.status, "accepted");
  assert.equal(twilioCalls.length, 1); assert.equal(twilioCalls.at(-1).to, v3.phone); assert.equal(sentEmails.length, before2.emails);
  const d3 = await deliveryFor(v3.schedule.id);
  assert(d3 && d3.channel === "text" && d3.state === "accepted");
  const msg3 = await m.smsMessage.findOne({ where: { operationKey: `reminder:${d3.id}:text` } });
  assert(msg3 && msg3.type === "Reminder" && msg3.state === "accepted" && msg3.actorId === null);
  ok("text reminder follows a previous accepted text");

  // WhatsApp: a previous accepted WhatsApp message wins.
  const v4 = await visit(labA, { preferred: "email" });
  await seedTextHistory({ labId: labA.id, scheduleId: v4.schedule.id, channel: "whatsapp", senderId: aSender.id });
  const r4 = await deliver(v4.schedule.id);
  assert.equal(r4.status, "accepted");
  assert.equal(whatsappCalls.length, 1); assert.equal(whatsappCalls.at(-1).to, v4.phone);
  const d4 = await deliveryFor(v4.schedule.id);
  assert(d4 && d4.channel === "whatsapp" && d4.state === "accepted");
  ok("WhatsApp reminder follows a previous accepted WhatsApp message");

  // Current-generation history beats newer history from another generation.
  const v5 = await visit(labA, { preferred: "text" });
  await seedEmailHistory({ scheduleId: v5.schedule.id, labId: labA.id, sentAt: moment(noon).subtract(3, "days").toDate() });
  await seedTextHistory({ labId: labA.id, scheduleId: v5.schedule.id, generation: 5, at: moment(noon).subtract(1, "day").toDate(), senderId: aSender.id });
  const emailsBefore5 = sentEmails.length;
  const r5 = await deliver(v5.schedule.id);
  assert.equal(r5.status, "accepted"); assert.equal(sentEmails.length, emailsBefore5 + 1); assert.equal(twilioCalls.length, 1);
  ok("current-generation email history beats newer history from another generation");

  // Preference alone chooses text.
  const v6 = await visit(labA, { preferred: "text" });
  const r6 = await deliver(v6.schedule.id);
  assert.equal(r6.status, "accepted"); assert.equal(twilioCalls.length, 2); assert.equal(twilioCalls.at(-1).to, v6.phone);
  ok("preferred text is used when there is no history");

  // A second lab uses its own sender.
  const v7 = await visit(labB, { preferred: "text" });
  const r7 = await deliver(v7.schedule.id);
  assert.equal(r7.status, "accepted"); assert.equal(twilioCalls.at(-1).from, bSender.phoneNumber);
  const d7 = await deliveryFor(v7.schedule.id);
  assert(d7 && d7.labId === labB.id && d7.channel === "text");
  ok("a second lab reminds from its own number");

  // An online visit goes by email even when text is preferred.
  const v8 = await visit(labA, { preferred: "text", studyType: "Online" });
  const emailsBefore8 = sentEmails.length; const textsBefore8 = twilioCalls.length;
  const r8 = await deliver(v8.schedule.id);
  assert.equal(r8.status, "accepted"); assert.equal(sentEmails.length, emailsBefore8 + 1); assert.equal(twilioCalls.length, textsBefore8);
  ok("online visits go by email even when text is preferred");

  // A study without a ReminderTemplate sends nothing and writes no row.
  const v9 = await visit(labA, { preferred: "email", reminderTemplate: "" });
  const countsBefore9 = { emails: sentEmails.length, texts: twilioCalls.length };
  const r9 = await deliver(v9.schedule.id);
  assert.equal(r9.status, "skipped"); assert.equal(r9.reason, "no-candidate");
  assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v9.schedule.id } }), 0);
  assert.equal(sentEmails.length, countsBefore9.emails); assert.equal(twilioCalls.length, countsBefore9.texts);
  ok("a study without a ReminderTemplate sends nothing and writes no row");

  // Unconfirmed, NoMoreContact and past visits send nothing.
  const v10 = await visit(labA, { status: "TBD" });
  assert.equal((await deliver(v10.schedule.id)).status, "skipped");
  const v11 = await visit(labA, { noMoreContact: true });
  assert.equal((await deliver(v11.schedule.id)).status, "skipped");
  const v12 = await visit(labA, { when: moment(noon).subtract(1, "day").toDate() });
  assert.equal((await deliver(v12.schedule.id)).status, "skipped");
  assert.equal(await m.reminderDelivery.count({ where: { scheduleId: [v10.schedule.id, v11.schedule.id, v12.schedule.id] } }), 0);
  ok("unconfirmed, NoMoreContact and past visits send nothing");

  // STOP blocks the text and the reminder goes by email instead.
  const v13 = await visit(labA, { preferred: "email" });
  await seedTextHistory({ labId: labA.id, scheduleId: v13.schedule.id, senderId: aSender.id });
  assert.equal(await ingestInbound({ sid: `SMstop-${id()}`, from: v13.phone, to: aSender.phoneNumber, body: "STOP" }), "saved");
  assert.equal(await m.smsOptOut.count({ where: { activePhone: v13.phone } }), 1);
  const emailsBefore13 = sentEmails.length; const textsBefore13 = twilioCalls.length;
  const r13 = await deliver(v13.schedule.id);
  assert.equal(r13.status, "accepted"); assert.equal(twilioCalls.length, textsBefore13); assert.equal(sentEmails.length, emailsBefore13 + 1);
  ok("STOP stops the text and the reminder goes by email instead");

  // A refused text falls back to email exactly once.
  const v14 = await visit(labA, { preferred: "text" });
  fakeTwilio.simulateError21610(v14.phone);
  const emailsBefore14 = sentEmails.length; const textsBefore14 = twilioCalls.length;
  const r14 = await deliver(v14.schedule.id);
  assert.equal(r14.status, "fallback"); assert.equal(r14.fallback, "completed");
  assert.equal(twilioCalls.length, textsBefore14 + 1); assert.equal(sentEmails.length, emailsBefore14 + 1);
  const d14 = await deliveryFor(v14.schedule.id);
  assert(d14 && d14.state === "completed" && d14.fallbackChannel === "email" && d14.fallbackReason === "provider-refusal");
  ok("a refused text falls back to email exactly once");

  // No email and no usable WhatsApp: staff are asked to call.
  const v15 = await visit(labB, { preferred: "text", noEmail: true });
  fakeTwilio.simulateError21610(v15.phone);
  const adminBefore15 = sentAdmin.length; const emailsBefore15 = sentEmails.length;
  const r15 = await deliver(v15.schedule.id);
  assert.equal(r15.status, "fallback"); assert.equal(r15.fallback, "completed");
  assert.equal(sentAdmin.length, adminBefore15 + 1); assert.equal(sentEmails.length, emailsBefore15);
  const d15 = await deliveryFor(v15.schedule.id);
  assert(d15 && d15.state === "completed" && d15.channel === "text" && d15.fallbackChannel === "staff-notice");
  ok("no email and a refused text asks staff to call");

  // Lab B has no Reminder WhatsApp template, so a WhatsApp preference falls back to email.
  const v16 = await visit(labB, { preferred: "whatsapp" });
  const emailsBefore16 = sentEmails.length; const waBefore16 = whatsappCalls.length;
  const r16 = await deliver(v16.schedule.id);
  assert.equal(r16.status, "accepted"); assert.equal(sentEmails.length, emailsBefore16 + 1); assert.equal(whatsappCalls.length, waBefore16);
  ok("a missing WhatsApp template falls back to email");

  // An uncertain email leaves the delivery uncertain and does not fall back.
  const v17 = await visit(labA, { preferred: "email" });
  failNextEmailUncertain = true;
  const r17 = await deliver(v17.schedule.id);
  assert.equal(r17.status, "uncertain");
  const d17 = await deliveryFor(v17.schedule.id);
  assert(d17 && d17.state === "uncertain" && !d17.fallbackChannel);
  ok("an uncertain email leaves the delivery uncertain and does not fall back");

  // A staff Reminder text already sent stops everything.
  const v18 = await visit(labA, { preferred: "text" });
  await m.smsMessage.create({
    senderId: aSender.id, labId: labA.id, channel: "sms", direction: "out", type: "Reminder", state: "accepted",
    acceptedAt: moment(noon).subtract(1, "hour").toDate(), scheduleId: v18.schedule.id, bookingGeneration: 1,
    body: "Staff reminder.", segments: 1, fromNumber: aSender.phoneNumber, toNumber: v18.phone,
    reference: `staff-${id()}`, operationKey: null,
  });
  const textsBefore18 = twilioCalls.length; const emailsBefore18 = sentEmails.length;
  const r18 = await deliver(v18.schedule.id);
  assert.equal(r18.status, "skipped"); assert.equal(r18.reason, "staff-reminder");
  assert.equal(twilioCalls.length, textsBefore18); assert.equal(sentEmails.length, emailsBefore18);
  ok("a staff Reminder text already sent stops everything");

  // Follow-up completes a delivered text and does not resend an accepted one.
  const msg3Row = await m.smsMessage.findOne({ where: { operationKey: `reminder:${d3.id}:text` } });
  await service.reminderFollowUp(noon);
  await d3.reload(); assert.equal(d3.state, "accepted"); assert.equal(twilioCalls.length, textsBefore18);
  await recordStatus({ reference: msg3Row.reference, sid: msg3Row.twilioSid, status: "delivered", at: noon });
  await service.reminderFollowUp(noon);
  await d3.reload(); assert.equal(d3.state, "completed"); assert(d3.completedAt);
  ok("follow-up completes a delivered text and never resends an accepted one");

  // Follow-up falls back to email when an accepted text later fails.
  const v19 = await visit(labA, { preferred: "text" });
  const r19 = await deliver(v19.schedule.id);
  assert.equal(r19.status, "accepted");
  const d19 = await deliveryFor(v19.schedule.id);
  const msg19 = await m.smsMessage.findOne({ where: { operationKey: `reminder:${d19.id}:text` } });
  await recordStatus({ reference: msg19.reference, sid: msg19.twilioSid, status: "failed", errorCode: "30008", at: noon });
  const emailsBefore19 = sentEmails.length;
  await service.reminderFollowUp(noon);
  await d19.reload();
  assert.equal(d19.state, "completed"); assert.equal(d19.fallbackChannel, "email"); assert.equal(sentEmails.length, emailsBefore19 + 1);
  ok("follow-up falls back to email when an accepted text later fails");

  // A stale reserved row is retried by follow-up, once.
  const v20 = await visit(labA, { preferred: "text" });
  await m.reminderDelivery.create({
    labId: labA.id, scheduleId: v20.schedule.id, bookingGeneration: 1, appointmentTime: tomorrow,
    channel: "text", state: "reserved", reservedAt: moment(noon).subtract(11, "minutes").toDate(),
  });
  const textsBefore20 = twilioCalls.length;
  await service.reminderFollowUp(noon);
  assert.equal(twilioCalls.length, textsBefore20 + 1);
  const d20 = await deliveryFor(v20.schedule.id);
  assert(d20 && d20.state === "accepted"); assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v20.schedule.id } }), 1);
  ok("follow-up retries a stale reserved row once");

  // Two runs at once still send one text, under the unique key.
  const v21 = await visit(labA, { preferred: "text" });
  const textsBefore21 = twilioCalls.length;
  await Promise.all([deliver(v21.schedule.id), deliver(v21.schedule.id)]);
  assert.equal(twilioCalls.length, textsBefore21 + 1);
  assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v21.schedule.id } }), 1);
  ok("two runs at once send one text under the unique key");

  // A moved visit is skipped by follow-up without a new row.
  const v22 = await visit(labA, { preferred: "text" });
  assert.equal((await deliver(v22.schedule.id)).status, "accepted");
  await m.schedule.update({ AppointmentTime: moment(tomorrow).add(1, "day").toDate() }, { where: { id: v22.schedule.id } });
  await service.reminderFollowUp(noon);
  const d22 = await deliveryFor(v22.schedule.id);
  assert(d22 && d22.state === "skipped");
  assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v22.schedule.id } }), 1);
  ok("a moved visit is skipped by follow-up without a new row");

  // Switch off: email only, whatever the history or preference says.
  const v23 = await visit(labA, { preferred: "text" });
  await seedTextHistory({ labId: labA.id, scheduleId: v23.schedule.id, senderId: aSender.id });
  process.env.MESSAGE_REMINDERS_ENABLED = "false";
  try {
    const emailsBefore23 = sentEmails.length; const textsBefore23 = twilioCalls.length;
    const r23 = await deliver(v23.schedule.id);
    assert.equal(r23.status, "accepted"); assert.equal(sentEmails.length, emailsBefore23 + 1); assert.equal(twilioCalls.length, textsBefore23);
    const v24 = await visit(labA, { preferred: "text", reminderTemplate: "" });
    const r24 = await deliver(v24.schedule.id);
    assert.equal(r24.status, "skipped"); assert.equal(r24.reason, "no-candidate");
    assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v24.schedule.id } }), 0);
  } finally { process.env.MESSAGE_REMINDERS_ENABLED = "true"; }
  ok("switch off sends email only, and still nothing without a ReminderTemplate");

  // A failed staff notice is collected as an AggregateError, not hidden.
  const v25 = await visit(labB, { preferred: "text", noEmail: true });
  fakeTwilio.simulateError21610(v25.phone);
  failNextAdminEmail = true;
  await assert.rejects(
    service.processFamilyReminders([await load(v25.schedule.id)]),
    error => error instanceof AggregateError && error.errors.length === 1
  );
  const d25 = await deliveryFor(v25.schedule.id);
  assert(d25 && d25.state === "failed");
  ok("a failed staff notice is collected as an AggregateError");

  // ─── Overlapping runs, crashes and late changes ──────────────────
  const other = createReminderDelivery({
    emailUtil: { sendLabEmail: fakeSendLabEmail, sendAdminEmail: fakeSendAdminEmail, getLabOAuth2Client: labId => ({ labId }) },
  });
  const minutes = count => moment(noon).add(count, "minutes").toDate();
  const textsTo = v => twilioCalls.filter(({ to }) => to === v.phone).length;
  const emailsTo = v => sentEmails.filter(({ to }) => String(to).includes(v.family.Email)).length;
  const messageOf = async delivery => m.smsMessage.findOne({ where: { operationKey: `reminder:${delivery.id}:text` } });
  const seedDelivery = (v, values) => m.reminderDelivery.create({
    labId: labA.id, scheduleId: v.schedule.id, bookingGeneration: 1, appointmentTime: tomorrow, channel: "text", reservedAt: minutes(-11), ...values,
  });
  const seedReminder = async (v, delivery, state) => m.smsMessage.create({
    senderId: aSender.id, labId: labA.id, channel: "sms", direction: "out", type: "Reminder", state, acceptedAt: minutes(-11),
    familyId: v.family.id, scheduleId: v.schedule.id, bookingGeneration: 1, body: "Reminder.", segments: 1,
    fromNumber: aSender.phoneNumber, toNumber: v.phone, reference: `seed-${id()}`, operationKey: `reminder:${delivery.id}:text`,
  });
  const undeliver = async (delivery) => {
    const message = await messageOf(delivery);
    await recordStatus({ reference: message.reference, sid: message.twilioSid, status: "undelivered", errorCode: "30003", at: noon });
  };

  for (const preferred of ["text", "email"]) {
    const v = await visit(labA, { preferred });
    const loaded = await Promise.all(Array.from({ length: 6 }, () => load(v.schedule.id)));
    await Promise.all(loaded.map((schedule, i) => (i % 2 ? service : other).deliverReminder(schedule, noon)));
    assert.deepEqual([textsTo(v), emailsTo(v)], preferred === "text" ? [1, 0] : [0, 1]);
    assert.equal(await m.reminderDelivery.count({ where: { scheduleId: v.schedule.id } }), 1);
    ok(`six simultaneous runs send one reminder by ${preferred}`);
  }

  const w1 = await visit(labA, { preferred: "text" });
  fakeTwilio.simulateError21610(w1.phone);
  await Promise.all([deliver(w1.schedule.id), ...Array.from({ length: 5 }, () => other.reminderFollowUp(noon))]);
  await other.reminderFollowUp(noon);
  assert.deepEqual([textsTo(w1), emailsTo(w1)], [1, 1]);
  ok("the daily job and the follow-up together send one fallback");

  const w2 = await visit(labA, { preferred: "text", noEmail: true });
  await seedDelivery(w2, { state: "failed", fallbackChannel: "staff-notice", fallbackReason: "undelivered" });
  const adminBefore = sentAdmin.length;
  await Promise.all([service.reminderFollowUp(noon), other.reminderFollowUp(noon)]);
  assert.equal(sentAdmin.length, adminBefore + 1); assert.equal((await deliveryFor(w2.schedule.id)).state, "completed");
  ok("two servers finishing the same interrupted fallback send one notice");

  const w3 = await visit(labA, { preferred: "text" });
  await deliver(w3.schedule.id); await undeliver(await deliveryFor(w3.schedule.id));
  await service.reminderFollowUp(noon); await service.reminderFollowUp(minutes(11));
  assert.deepEqual([textsTo(w3), emailsTo(w3)], [1, 1]);
  ok("a text reported undelivered later gets one fallback, not two");

  const w4 = await visit(labA, { preferred: "text" });
  twilioError = Object.assign(new Error("timeout"), { code: "SMS_UNREACHABLE", definitive: false });
  assert.equal((await deliver(w4.schedule.id)).status, "uncertain");
  await service.reminderFollowUp(noon); await service.reminderFollowUp(minutes(11)); await deliver(w4.schedule.id);
  assert.deepEqual([textsTo(w4), emailsTo(w4)], [1, 0]);
  const unclear = await messageOf(await deliveryFor(w4.schedule.id));
  await recordStatus({ reference: unclear.reference, sid: `SMlate-${id().slice(0, 8)}`, status: "delivered", at: noon });
  await service.reminderFollowUp(minutes(12)); await w4.schedule.reload();
  assert.equal(Number(w4.schedule.Reminded), 1); assert.deepEqual([textsTo(w4), emailsTo(w4)], [1, 0]);
  ok("an unclear text is never repeated, and counts once it is confirmed");

  const w5 = await visit(labA, { preferred: "text" });
  const crashed = await seedDelivery(w5, { state: "reserved" });
  const accepted = await seedReminder(w5, crashed, "accepted");
  await service.reminderFollowUp(noon); await crashed.reload();
  assert.deepEqual([textsTo(w5), emailsTo(w5)], [0, 0]); assert.equal(crashed.state, "accepted"); assert.equal(Number(crashed.smsMessageId), Number(accepted.id));
  ok("a crash after the text was accepted does not send it again");

  const w6 = await visit(labA, { preferred: "text" });
  const lost = await seedDelivery(w6, { state: "failed" });
  await lost.update({ smsMessageId: (await seedReminder(w6, lost, "undelivered")).id });
  await service.reminderFollowUp(noon); await service.reminderFollowUp(minutes(11));
  assert.deepEqual([textsTo(w6), emailsTo(w6)], [0, 1]);
  ok("a crash before the fallback was claimed still gives one fallback");

  const changes = {
    "do not contact": v => m.family.update({ NoMoreContact: 1 }, { where: { id: v.family.id } }),
    "a cancelled visit": v => m.schedule.update({ Status: "Cancelled" }, { where: { id: v.schedule.id } }),
    "a moved visit": v => m.schedule.update({ AppointmentTime: moment(tomorrow).add(7, "days").toDate() }, { where: { id: v.schedule.id } }),
  };
  for (const [name, change] of Object.entries(changes)) {
    const during = await visit(labA, { preferred: "email" });
    const loaded = await load(during.schedule.id); await change(during);
    await service.deliverReminder(loaded, noon);
    assert.deepEqual([textsTo(during), emailsTo(during)], [0, 0]);
    const after = await visit(labA, { preferred: "text" });
    await deliver(after.schedule.id); await undeliver(await deliveryFor(after.schedule.id)); await change(after);
    await service.reminderFollowUp(noon); await service.reminderFollowUp(minutes(11));
    assert.deepEqual([textsTo(after), emailsTo(after)], [1, 0]);
    assert.equal(await m.reminderDelivery.count({ where: { scheduleId: after.schedule.id } }), 1);
    ok(`${name} during the run stops the reminder and its fallback`);
  }

  const w7 = await visit(labA, { preferred: "whatsapp" });
  await ingestInbound({ sid: `SMstop-${id()}`, from: w7.phone, to: aSender.phoneNumber, body: "STOP" });
  const whatsappBefore = whatsappCalls.length; await deliver(w7.schedule.id);
  assert.equal(whatsappCalls.length, whatsappBefore); assert.equal(emailsTo(w7), 1);
  ok("STOP also stops the WhatsApp reminder, and the email goes instead");

  for (const preferred of ["text", "email"]) {
    const v = await visit(labA, { preferred });
    const old = "2026-01-05 12:00:00";
    await m.schedule.sequelize.query("UPDATE `Schedule` SET updatedAt = ? WHERE id = ?", { replacements: [old, v.schedule.id] });
    await v.schedule.reload(); const before = +v.schedule.updatedAt;
    await deliver(v.schedule.id); await v.schedule.reload();
    assert.equal(Number(v.schedule.Reminded), 1); assert.equal(+v.schedule.updatedAt, before);
  }
  ok("Reminded is set without touching updatedAt");

  await m.systemSetting.upsert({ SettingKey: `LabSettings_${labA.id}`,
    SettingValue: JSON.stringify({ defaultContactMethod: "whatsapp" }) });
  for (const [lab, preferred, expected] of [[labA, "default", "whatsapp"], [labB, "default", "email"], [labA, "email", "email"]]) {
    const v = await visit(lab, { preferred });
    assert.equal(await service.chooseChannel(await load(v.schedule.id)), expected);
  }
  ok("the lab default applies only to that lab's families without a preference or booking history");

  const withdrawn = await visit(labA, { preferred: "email" });
  beforeEmailReservation = () => changes["do not contact"](withdrawn);
  try {
    assert.equal((await deliver(withdrawn.schedule.id)).status, "skipped");
    assert.equal(emailsTo(withdrawn), 0);
  } finally { beforeEmailReservation = null; }
  ok("withdrawal during Gmail setup stops the email before it is reserved");

  console.log("ALL OK"); process.exit(0);
})().catch((error) => { console.error("FAILED", error); process.exit(1); });
