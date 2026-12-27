#!/usr/bin/env node
// WhatsApp checks against a real MariaDB, with the fake Meta.
//   DB_NAME=DRDB_WA_TEST DB_HOST=... DB_USER=... DB_PASS=... node scripts/check_whatsapp.js
// Use an empty, disposable database. Its name must end in _TEST.
const assert = require("assert");
if (!/_TEST$/.test(process.env.DB_NAME || "")) { console.error("Set DB_NAME to a disposable database ending in _TEST."); process.exit(1); }
Object.assign(process.env, {
  NODE_ENV: "test", TIMEZONE: "America/Toronto", WHATSAPP_ENABLED: "true",
  WHATSAPP_APP_SECRET: "test-secret", WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_PUBLIC_URL: "https://wa.example.org", WHATSAPP_TEST_NUMBERS: "4165550190",
});
delete process.env.WHATSAPP_ACCESS_TOKEN; // Never the real service.
const express = require("express");
const moment = require("moment-timezone");
const m = require("../api/models/DRDB");
const whatsappClient = require("../api/services/whatsapp/whatsappClient");
const fake = require("../demo/fakeWhatsApp").createFakeWhatsApp();
const { send, preview, reply, sendTest } = require("../api/services/sms/send");
const { ingestWhatsAppInbound } = require("../api/services/sms/ingest");
const { recordStatus } = require("../api/services/sms/delivery");
const { saveRules } = require("../api/services/communication/enrollmentCoverage");
const webhook = require("../api/routes/whatsappWebhook");
const policy = require("../api/services/communication/contactPolicy");

let n = 0;
const ok = name => console.log(`ok ${++n} ${name}`);
const id = () => require("crypto").randomUUID();
const noon = moment.tz("America/Toronto").hour(12).startOf("hour").toDate();
const calls = [];
const counted = {
  ...fake,
  sendTemplate: async (message) => { calls.push({ kind: "template", ...message }); return fake.sendTemplate(message); },
  sendText: async (message) => { calls.push({ kind: "text", ...message }); return fake.sendText(message); },
};
const sentTo = phone => calls.filter(({ to }) => to === phone).length;

(async () => {
  await m.schemaReady;
  for (let i = 0; i < 100 && !(await m.personnel.count()); i += 1) await new Promise(r => setTimeout(r, 200));
  whatsappClient.installProvider(counted);
  const actor = await m.personnel.findOne();
  const labA = await m.lab.findOne();
  const labB = await m.lab.create({ LabName: "Lab B", PI: "B", Email: "b@example.org" });

  const waOf = labEmail => fake.accounts.find((account) => account.labEmail === labEmail);
  const senderOf = async (lab, labEmail) => {
    const account = waOf(labEmail);
    return m.whatsappSender.create({
      labId: lab.id, phoneNumberId: account.phoneNumberId, wabaId: account.wabaId, phoneNumber: account.phoneNumber,
      verifiedName: account.verifiedName, displayName: lab.id === labA.id ? "Baby Lab, Test University" : "Child Lab, Test University",
      visitLocation: "12 Main St", enabled: true, lastWebhookAt: noon,
    });
  };
  const a = await senderOf(labA, "lab-a@example.org");
  await senderOf(labB, "lab-b@example.org");
  for (const lab of [labA, labB]) {
    const account = waOf(lab.id === labA.id ? "lab-a@example.org" : "lab-b@example.org");
    for (const type of ["Confirmation", "ScheduleUpdate", "Reminder", "Reschedule", "cancelledReminder", "noShowReminder"]) {
      const template = fake.templateFor(account.wabaId, type);
      const bodyPart = template.components.find((c) => c.type === "BODY");
      await m.whatsappTemplate.create({
        labId: lab.id, type, templateId: template.id, name: template.name, language: template.language,
        body: bodyPart.text, footer: null, status: template.status, category: template.category, checkedAt: noon,
      });
    }
  }
  await saveRules([{ id: "all", form: "A", evidence: "x", approvedOn: "2026-01-01", labs: [labA.id, labB.id], purposes: ["scheduling", "replies"], channels: ["sms", "whatsapp"], allFamilies: true }]);

  let next = 1000;
  const visit = async (lab, { phone, familyId } = {}) => {
    const cell = phone || `416555${next++}`;
    const family = familyId ? await m.family.findByPk(familyId) : await m.family.create({ NamePrimary: "Pat Test", CellPhone: cell });
    const study = await m.study.create({ StudyName: "Secret Study", Description: "d", PhoneScript: "", EmailTemplate: "", ReminderTemplate: "", FK_Lab: lab.id, FK_Personnel: actor.id, StudyType: "Behavioural" });
    const child = await m.child.create({ Name: "Robin Test", Sex: "F", DoB: "2025-01-01", FK_Family: family.id, IdWithinFamily: "a", Age: 700 });
    const schedule = await m.schedule.create({ Status: "Confirmed", AppointmentTime: moment(noon).add(3, "days").toDate(), ScheduledBy: actor.id, FK_Family: family.id });
    const appointment = await m.appointment.create({ FK_Study: study.id, FK_Child: child.id, FK_Schedule: schedule.id, FK_Family: family.id });
    return { family, schedule, phone: `+1${family.CellPhone}`, args: { labId: lab.id, scheduleId: schedule.id, appointmentIds: [appointment.id], type: "Confirmation", now: noon, channel: "whatsapp" } };
  };
  const waText = async (v) => {
    const { token } = await preview(v.args);
    return send({ ...v.args, actorId: actor.id, token, requestId: id() });
  };
  const inbound = async ({ from, body, senderRow = a, at = noon, fromUserId }) => ingestWhatsAppInbound({
    id: `wamid.check.${id().slice(0, 8)}`, from, fromUserId, body, sender: senderRow, at,
  });

  // Preview and sending
  const v1 = await visit(labA);
  const p1 = await preview(v1.args);
  assert(p1.eligible && p1.channel === "whatsapp" && p1.editable === false && p1.segments === 1 && p1.level === "ok");
  assert(p1.body.includes("Baby Lab, Test University") && p1.body.includes("12 Main St") && /Reply STOP/.test(p1.body));
  assert(!/Robin|Secret/.test(p1.body) && !JSON.stringify(p1).includes(v1.phone));
  await assert.rejects(preview({ ...v1.args, body: "hand written" }), { code: "BODY_NOT_EDITABLE" });
  await assert.rejects(preview({ ...v1.args, channel: "pigeon" }), { code: "INVALID_CHANNEL" });
  ok("preview renders the approved template and refuses hand-written bodies");
  const requestId = id();
  const clicks = await Promise.all(Array.from({ length: 6 }, () => send({ ...v1.args, actorId: actor.id, token: p1.token, requestId })));
  assert.equal(new Set(clicks.map(({ id: message }) => message)).size, 1); assert.equal(sentTo(v1.phone), 1);
  assert(calls.at(-1).kind === "template" && calls.at(-1).parameters.some(({ name }) => name === "lab"));
  ok("six clicks send one WhatsApp template message");
  const row1 = await m.smsMessage.findByPk(clicks[0].id);
  assert.equal(row1.channel, "whatsapp"); assert(row1.whatsappId);
  await recordStatus({ reference: row1.reference, sid: row1.whatsappId, status: "delivered", channel: "whatsapp", sender: a });
  await row1.reload(); assert.equal(row1.state, "delivered"); ok("a delivery status lands on the WhatsApp row");

  // A template edited at Meta makes the preview stale
  const v2 = await visit(labA);
  const stale = await preview(v2.args);
  const mapping = await m.whatsappTemplate.findOne({ where: { labId: labA.id, type: "Confirmation" } });
  fake.changeBody(mapping.templateId, "Hello from {{lab}}: Your visit is now {{when}}. Where: {{where}}. Reply STOP to opt out.");
  await assert.rejects(send({ ...v2.args, actorId: actor.id, token: stale.token, requestId: id() }), { code: "PREVIEW_STALE" });
  fake.changeBody(mapping.templateId, "Hello from {{lab}}: Your visit is booked for {{when}}. Where: {{where}}. Reply STOP to opt out.");
  ok("an edited template makes the token stale");

  // Replies inside and after the 24-hour window
  assert.equal(await inbound({ from: v1.phone.slice(1), body: "Can we come at 2?" }), "saved");
  const c1 = await m.smsConversation.findOne({ where: { channel: "whatsapp", phone: v1.phone } });
  assert.equal(c1.familyId, v1.family.id); assert.equal(c1.scheduleId, v1.schedule.id);
  const answer = await reply({ labId: labA.id, actorId: actor.id, conversationId: c1.id, body: "Yes, 2 PM works.", requestId: id(), now: moment(noon).add(1, "hour").toDate() });
  assert.equal(answer.state, "accepted"); assert.equal(calls.at(-1).kind, "text"); assert.equal(calls.at(-1).body, "Yes, 2 PM works.");
  ok("a reply inside 24 hours uses free text");
  assert.equal(await inbound({ from: v1.phone.slice(1), body: "Still ok?", at: moment(noon).add(2, "days").toDate() }), "saved");
  await assert.rejects(reply({ labId: labA.id, actorId: actor.id, conversationId: c1.id, body: "Too late", requestId: id(), outsideHours: true, now: moment(noon).add(3, "days").toDate() }), { code: "REPLY_WINDOW_CLOSED" });
  ok("a reply after 24 hours is refused, even outside hours");

  // Webhook: signature through express, then duplicate inbound
  const app = express();
  app.use("/api/whatsapp/webhook", express.raw({ type: () => true, limit: "5mb" }));
  app.use("/api/whatsapp/webhook", webhook);
  const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  const post = (payload, signature) => {
    const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
    return fetch(`http://127.0.0.1:${server.address().port}/api/whatsapp/webhook`, {
      method: "POST", body: raw,
      headers: { "Content-Type": "application/json", ...(signature ? { "X-Hub-Signature-256": signature } : {}) },
    });
  };
  const payload = { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: a.phoneNumberId }, messages: [{ id: "wamid.webhook.1", from: v1.phone.slice(1), timestamp: Math.floor(noon.getTime() / 1000), type: "text", text: { body: "From the webhook" } }] } }] }] };
  assert.equal((await post(payload, "sha256=deadbeef")).status, 403);
  assert.equal((await post(payload)).status, 403);
  assert.equal((await post(payload, webhook.signatureFor(Buffer.from(JSON.stringify(payload)), "test-secret"))).status, 200);
  assert.equal((await post(payload, webhook.signatureFor(Buffer.from(JSON.stringify(payload)), "test-secret"))).status, 200);
  assert.equal(await m.smsMessage.count({ where: { whatsappId: "wamid.webhook.1", channel: "whatsapp" } }), 1);
  ok("bad webhook signatures are refused and duplicates are saved once"); server.close();

  // STOP blocks both channels
  const v3 = await visit(labA); await waText(v3);
  assert.equal(await inbound({ from: v3.phone.slice(1), body: "STOP" }), "saved");
  assert.equal(await m.smsOptOut.count({ where: { activePhone: v3.phone, source: "whatsapp-stop" } }), 1);
  assert.equal(await m.smsSenderBlock.count(), 0);
  const previewAfterStop = await preview(v3.args);
  assert(previewAfterStop.reasons.some(({ code }) => code === "NUMBER_BLOCKED"));
  await assert.rejects(send({ ...v3.args, actorId: actor.id, token: previewAfterStop.token, requestId: id() }), { code: "SMS_NOT_ALLOWED" });
  const smsCheck = await policy.checkSms({ familyId: v3.family.id, labId: labA.id, purpose: "scheduling", now: noon, channel: "sms" });
  assert(smsCheck.reasons.includes("NUMBER_BLOCKED"));
  assert.equal(sentTo(v3.phone), 1); ok("STOP on WhatsApp blocks both channels and writes no Twilio sender block");

  // A hidden number is saved unlinked, keyed by from_user_id
  assert.equal(await inbound({ from: "", fromUserId: "user-hidden-1", body: "Hello from a username" }), "saved");
  const hidden = await m.smsMessage.findOne({ where: { channel: "whatsapp", fromNumber: "" } });
  assert(hidden && hidden.familyId === null);
  const hiddenConversation = await m.smsConversation.findOne({ where: { channel: "whatsapp", whatsappUserId: "user-hidden-1" } });
  assert(hiddenConversation && hiddenConversation.phone === "");
  ok("a hidden number is saved unlinked by from_user_id");

  // Test sends go only to test numbers
  await assert.rejects(sendTest({ labId: labA.id, actorId: actor.id, to: v1.phone, type: "Confirmation", requestId: id(), now: noon, channel: "whatsapp" }), { code: "NOT_A_TEST_NUMBER" });
  const testResult = await sendTest({ labId: labA.id, actorId: actor.id, to: "4165550190", type: "Confirmation", requestId: id(), now: noon, channel: "whatsapp" });
  assert.equal(testResult.state, "accepted");
  ok("test WhatsApp messages go only to test numbers");
  console.log("ALL OK"); process.exit(0);
})().catch((error) => { console.error("FAILED", error); process.exit(1); });
