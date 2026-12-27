#!/usr/bin/env node
// Text messaging checks against a real MariaDB, with the fake Twilio.
//   DB_NAME=DRDB_SMS_TEST DB_HOST=... DB_USER=... DB_PASS=... node scripts/check_sms.js
// Use an empty, disposable database. Its name must end in _TEST.
const assert = require("assert");
if (!/_TEST$/.test(process.env.DB_NAME || "")) { console.error("Set DB_NAME to a disposable database ending in _TEST."); process.exit(1); }
Object.assign(process.env, {
  NODE_ENV: "test", TIMEZONE: "America/Toronto", SMS_ENABLED: "true", TWILIO_ACCOUNT_SID: "AC_test", TWILIO_AUTH_TOKEN: "test-token",
  SMS_PUBLIC_URL: "https://sms.example.org", SMS_TEST_NUMBERS: "4165550190",
});
delete process.env.TWILIO_API_KEY; // Never the real service.
const express = require("express");
const moment = require("moment-timezone");
const m = require("../api/models/DRDB");
const client = require("../api/services/sms/twilioClient");
const fake = require("../demo/fakeTwilio");
const { send, preview, reply, sendTest } = require("../api/services/sms/send");
const { ingestInbound } = require("../api/services/sms/ingest");
const reconcile = require("../api/services/sms/reconcile");
const { recordStatus } = require("../api/services/sms/delivery");
const queue = require("../api/services/sms/conversations");
const { saveRules } = require("../api/services/communication/enrollmentCoverage");
const webhook = require("../api/routes/smsWebhook");

// The checks run at a fixed noon, so a healthy synchronization must look recent then.
const syncAll = async () => {
  await reconcile.syncAll();
  await m.smsSender.update({ lastSyncAt: noon }, { where: { syncError: null, lastSyncAt: { [require("sequelize").Op.gt]: new Date(1000) } } });
};
let n = 0;
const ok = name => console.log(`ok ${++n} ${name}`);
const id = () => require("crypto").randomUUID();
const noon = moment.tz("America/Toronto").hour(12).startOf("hour").toDate();
const calls = [];
const counted = { ...fake, sendMessage: async (message) => { calls.push(message); return fake.sendMessage(message); } };

(async () => {
  await m.schemaReady;
  for (let i = 0; i < 100 && !(await m.personnel.count()); i += 1) await new Promise(r => setTimeout(r, 200));
  client.installProvider(counted);
  const actor = await m.personnel.findOne();
  const labA = await m.lab.findOne();
  const labB = await m.lab.create({ LabName: "Lab B", PI: "B", Email: "b@example.org" });
  const senderOf = (labId, phoneNumber, displayName) => m.smsSender.create({ labId, phoneNumber, displayName, visitLocation: "12 Main St", enabled: true, lastSyncAt: noon });
  const a = await senderOf(labA.id, "+14165550100", "Baby Lab, Test University");
  const b = await senderOf(labB.id, "+14165550200", "Child Lab, Test University");
  await saveRules([{ id: "all", form: "A", evidence: "x", approvedOn: "2026-01-01", labs: [labA.id, labB.id], purposes: ["scheduling", "replies"], allFamilies: true }]);

  let next = 1000;
  const visit = async (lab, { phone, familyId } = {}) => {
    const cell = phone || `416555${next++}`;
    const family = familyId ? await m.family.findByPk(familyId) : await m.family.create({ NamePrimary: "Pat Test", CellPhone: cell });
    const study = await m.study.create({ StudyName: "Secret Study", Description: "d", PhoneScript: "", EmailTemplate: "", ReminderTemplate: "", FK_Lab: lab.id, FK_Personnel: actor.id, StudyType: "Behavioural" });
    const child = await m.child.create({ Name: "Robin Test", Sex: "F", DoB: "2025-01-01", FK_Family: family.id, IdWithinFamily: "a", Age: 700 });
    const schedule = await m.schedule.create({ Status: "Confirmed", AppointmentTime: moment(noon).add(3, "days").toDate(), ScheduledBy: actor.id, FK_Family: family.id });
    const appointment = await m.appointment.create({ FK_Study: study.id, FK_Child: child.id, FK_Schedule: schedule.id, FK_Family: family.id });
    return { family, schedule, phone: `+1${family.CellPhone}`, args: { labId: lab.id, scheduleId: schedule.id, appointmentIds: [appointment.id], type: "Confirmation", now: noon } };
  };
  const text = async (v, extra = {}) => {
    const { token } = await preview({ ...v.args, body: extra.body });
    return send({ ...v.args, actorId: actor.id, token, requestId: id(), ...extra });
  };
  const sentTo = phone => calls.filter(({ to }) => to === phone).length;

  // Sending
  const v1 = await visit(labA);
  const p1 = await preview(v1.args);
  assert(p1.eligible && p1.body.startsWith("Baby Lab, Test University: ") && /Reply STOP/.test(p1.body) && p1.body.includes("12 Main St"));
  assert(!/Robin|Secret/.test(p1.body) && !JSON.stringify(p1).includes(v1.phone));
  ok("preview names the lab, tells how to stop, and hides the child, study and number");
  const requestId = id();
  const clicks = await Promise.all(Array.from({ length: 6 }, () => send({ ...v1.args, actorId: actor.id, token: p1.token, requestId })));
  assert.equal(new Set(clicks.map(({ id: message }) => message)).size, 1); assert.equal(sentTo(v1.phone), 1); ok("six clicks send one text");

  const v2 = await visit(labA);
  const stale = await preview(v2.args);
  await m.schedule.update({ AppointmentTime: moment(noon).add(5, "days").toDate() }, { where: { id: v2.schedule.id } });
  await assert.rejects(send({ ...v2.args, actorId: actor.id, token: stale.token, requestId: id() }), { code: "PREVIEW_STALE" });
  const p2 = await preview(v2.args);
  await v2.family.update({ CellPhone: "4165559999" });
  await assert.rejects(send({ ...v2.args, actorId: actor.id, token: p2.token, requestId: id() }), { code: "PREVIEW_STALE" });
  assert.equal(sentTo(v2.phone) + sentTo("+14165559999"), 0); ok("a moved visit or changed number needs a new preview");
  assert((await preview({ ...v2.args, body: "See you Monday at 1" })).warnings.some(w => w.includes("saved visit time")));
  await assert.rejects(preview({ ...v2.args, body: "See you tomorrow" }), { code: "NOT_TOMORROW" });
  await assert.rejects(preview({ ...v2.args, type: "Introduction" }), { code: "TYPE_NOT_AVAILABLE" });
  await assert.rejects(text(v2, { now: moment(noon).hour(21).toDate(), body: "Hi" }), { code: "SMS_NOT_ALLOWED" });
  ok("wrong wording, invitations and late texts are refused");

  // Unclear answers are never repeated
  const v3 = await visit(labA);
  const real = counted.sendMessage;
  counted.sendMessage = async (message) => { calls.push(message); throw Object.assign(new Error("timeout"), { code: "SMS_UNREACHABLE", definitive: false }); };
  const unclear = await text(v3);
  counted.sendMessage = real;
  assert.equal(unclear.state, "uncertain");
  await assert.rejects(text(v3), { code: "TEXT_UNSETTLED" }); await syncAll(); assert.equal(sentTo(v3.phone), 1);
  const row3 = await m.smsMessage.findByPk(unclear.id);
  await recordStatus({ reference: row3.reference, sid: "SMlate", status: "delivered" }); await row3.reload();
  assert.equal(row3.state, "delivered");
  await recordStatus({ reference: row3.reference, sid: "SMlate", status: "sent" }); await row3.reload(); assert.equal(row3.state, "delivered");
  assert.equal(await recordStatus({ reference: row3.reference, sid: "SMother", status: "failed" }), null); ok("a timeout is not resent, and late or foreign events change nothing");

  // Webhook
  const app = express(); app.use(express.urlencoded({ extended: true })); app.use("/api/sms/webhook", webhook);
  const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  const post = (path, params, signature) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: "POST", body: new URLSearchParams(params),
    headers: { "X-Twilio-Signature": signature ?? webhook.signatureFor("test-token", `https://sms.example.org${path}`, params) },
  });
  const inbound = { AccountSid: "AC_test", MessageSid: "SMw1", From: v1.phone, To: a.phoneNumber, Body: "Can we come at 2?", NumMedia: "0" };
  assert.equal((await post("/api/sms/webhook/inbound", inbound, "bad")).status, 403);
  const other = { ...inbound, AccountSid: "AC_other" }; assert.equal((await post("/api/sms/webhook/inbound", other)).status, 403);
  assert.equal(await m.smsMessage.count({ where: { twilioSid: "SMw1" } }), 0);
  const both = await Promise.all([post("/api/sms/webhook/inbound", inbound), post("/api/sms/webhook/inbound", inbound)]);
  assert.deepEqual(both.map(r => r.status), [200, 200]); assert.equal(await m.smsMessage.count({ where: { twilioSid: "SMw1" } }), 1);
  ok("bad signatures are refused and repeats are saved once"); server.close();

  // Matching and replies
  const c1 = await m.smsConversation.findOne({ where: { phone: v1.phone } });
  assert.equal(c1.familyId, v1.family.id); assert.equal(c1.scheduleId, v1.schedule.id); assert.equal(c1.status, "new");
  const answer = await reply({ labId: labA.id, actorId: actor.id, conversationId: c1.id, body: "Yes, 2 PM works.", requestId: id(), now: noon });
  assert.equal(answer.state, "accepted"); assert.equal(calls.at(-1).body, "Yes, 2 PM works."); ok("a reply is linked to its family and visit, and staff can answer");
  await assert.rejects(reply({ labId: labB.id, actorId: actor.id, conversationId: c1.id, body: "x", requestId: id(), now: noon }), { code: "CONVERSATION_NOT_FOUND" });
  await assert.rejects(queue.read({ labId: labB.id, id: c1.id }), { code: "CONVERSATION_NOT_FOUND" }); ok("another lab cannot open or answer it");
  await m.family.create({ NamePrimary: "Shares number", Phone: v1.phone.slice(2) });
  await ingestInbound({ sid: "SMshared", from: v1.phone, to: a.phoneNumber, body: "Hello" });
  const shared = await m.smsMessage.findOne({ where: { twilioSid: "SMshared" } }); assert.equal(shared.familyId, null);
  await assert.rejects(reply({ labId: labA.id, actorId: actor.id, conversationId: shared.conversationId, body: "x", requestId: id(), now: noon }), { code: "FAMILY_NOT_LINKED" });
  await assert.rejects(queue.change({ labId: labA.id, id: shared.conversationId, actorId: actor.id, changes: { familyId: v2.family.id } }), { code: "NUMBER_NOT_ON_FAMILY" });
  await queue.change({ labId: labA.id, id: shared.conversationId, actorId: actor.id, changes: { familyId: v1.family.id } });
  await assert.rejects(queue.change({ labId: labA.id, id: shared.conversationId, actorId: actor.id, changes: { status: "resolved", outcome: "answered", seenInboundAt: "2020-01-01" } }), { code: "NEW_TEXT" });
  ok("a shared number waits for staff, who can link only a family that has it");
  const v4 = await visit(labA); await text(v4); const v4b = await visit(labA, { familyId: v4.family.id }); await text(v4b);
  await ingestInbound({ sid: "SMtwo", from: v4.phone, to: a.phoneNumber, body: "ok" });
  const two = await m.smsMessage.findOne({ where: { twilioSid: "SMtwo" } }); assert.equal(two.familyId, v4.family.id); assert.strictEqual(two.scheduleId, null); ok("two open visits link the family");

  // Do not hide a parent's next message while a staff reply is in flight.
  counted.sendMessage = async message => {
    await ingestInbound({ sid: "SMduring", from: v4.phone, to: a.phoneNumber, body: "One more question" });
    return real(message);
  };
  await reply({ labId: labA.id, actorId: actor.id, conversationId: two.conversationId, body: "Thanks", requestId: id(), now: noon });
  counted.sendMessage = real;
  assert.equal((await m.smsConversation.findByPk(two.conversationId)).status, "new");
  ok("a new inbound text during dispatch still needs attention");

  const unknown = { sid: "SMcustom", from: "+14165557888", to: a.phoneNumber, body: "Custom keyword" };
  await ingestInbound(unknown);
  await ingestInbound({ ...unknown, optOutType: "STOP" });
  await ingestInbound({ ...unknown, optOutType: "STOP" });
  assert.equal(await m.smsOptOut.count({ where: { activePhone: unknown.from } }), 1);
  assert.equal(await m.smsMessage.count({ where: { twilioSid: unknown.sid, type: "OptOut" } }), 1);
  ok("a signed STOP classification arriving after polling takes effect once");

  // STOP across labs
  const v5 = await visit(labA); await text(v5); const v5b = await visit(labB, { familyId: v5.family.id });
  const waiting = await preview(v5b.args); assert(waiting.eligible);
  await ingestInbound({ sid: "SMstop", from: v5.phone, to: a.phoneNumber, body: "Stop." });
  await assert.rejects(send({ ...v5b.args, actorId: actor.id, token: waiting.token, requestId: id() }), { code: "SMS_NOT_ALLOWED" });
  await ingestInbound({ sid: "SMstart", from: v5.phone, to: a.phoneNumber, body: "START" });
  assert.deepEqual((await preview(v5b.args)).reasons.map(r => r.code), ["NUMBER_BLOCKED"]);
  await v5.family.reload(); assert.equal(v5.family.PreferredChannel, "email"); assert.equal(Number(v5.family.NoMoreContact), 0);
  assert.equal(sentTo(v5.phone), 1); ok("STOP to one lab blocks both, and START does not undo it");
  await ingestInbound({ sid: "SMunknown", from: "+14165557777", to: b.phoneNumber, body: "STOP" });
  assert.equal(await m.smsOptOut.count({ where: { activePhone: "+14165557777" } }), 1); ok("STOP from an unknown number is kept");
  const v6 = await visit(labB); const p6 = await preview(v6.args);
  const race = await Promise.allSettled([send({ ...v6.args, actorId: actor.id, token: p6.token, requestId: id() }), ingestInbound({ sid: "SMrace", from: v6.phone, to: b.phoneNumber, body: "STOP" })]);
  assert.equal(race[1].status, "fulfilled"); assert(sentTo(v6.phone) <= 1); await assert.rejects(text(v6), () => true); ok("STOP during a send is kept");
  const v7 = await visit(labA); fake.simulateError21610(v7.phone); const refused = await text(v7);
  assert.equal(refused.state, "failed"); assert.equal(await m.smsOptOut.count({ where: { activePhone: v7.phone, source: "provider-21610" } }), 1); ok("a Twilio opt-out refusal blocks the number");

  // Recovery while outbound is off
  process.env.SMS_ENABLED = "false";
  const v8 = await visit(labA);
  fake.addInbound({ from: v8.phone, to: a.phoneNumber, body: "STOP" });
  await a.update({ lastSyncAt: new Date(0) }); await syncAll(); await syncAll(); await a.reload();
  assert.equal(+new Date(a.lastSyncAt), +noon); assert.equal(await m.smsOptOut.count({ where: { activePhone: v8.phone } }), 1);
  assert.equal(await m.smsMessage.count({ where: { fromNumber: v8.phone } }), 1); ok("missed opt-outs are recovered once, with outbound off");
  const list = counted.listMessages; counted.listMessages = async () => { throw Object.assign(new Error("down"), { code: "SMS_UNREACHABLE" }); };
  await a.update({ lastSyncAt: new Date(0) }); await syncAll(); await a.reload(); assert.equal(+new Date(a.lastSyncAt), 0); assert.equal(a.syncError, "SMS_UNREACHABLE");
  counted.listMessages = list; process.env.SMS_ENABLED = "true";
  const v9 = await visit(labA); assert((await preview(v9.args)).reasons.some(r => r.code === "SYNC_STALE")); ok("sending pauses while opt-outs cannot be checked");
  await a.update({ lastSyncAt: noon });
  const old = await m.smsMessage.create({ senderId: a.id, labId: labA.id, direction: "out", type: "Confirmation", body: "x", fromNumber: a.phoneNumber, toNumber: v9.phone, state: "pending", scheduleId: v9.schedule.id, createdAt: new Date(Date.now() - 36e5) });
  await syncAll(); await old.reload(); assert.equal(old.errorCode, "NOT_SENT"); assert.equal(sentTo(v9.phone), 0); ok("a reserved text left by a crash is closed, not sent");
  await a.update({ lastSyncAt: noon });

  await assert.rejects(sendTest({ labId: labA.id, actorId: actor.id, to: v9.phone, type: "Confirmation", requestId: id(), now: noon }), { code: "NOT_A_TEST_NUMBER" });
  const testArgs = { labId: labA.id, actorId: actor.id, to: "4165550190", type: "Confirmation", requestId: id(), now: noon };
  await Promise.all([sendTest(testArgs), sendTest(testArgs)]); assert.equal(sentTo("+14165550190"), 1); assert(calls.at(-1).body.startsWith("[TEST] ")); ok("test texts go only to test numbers");
  const pendingTest = await m.smsMessage.create({
    senderId: a.id, labId: labA.id, direction: "out", type: "Test", body: "[TEST]", fromNumber: a.phoneNumber,
    toNumber: "+14165550190", state: "pending", operationKey: `test:${labA.id}:${actor.id}:pending-test-0001`,
  });
  assert.equal((await sendTest({ ...testArgs, requestId: "pending-test-0001" })).id, pendingTest.id);
  assert.equal(sentTo("+14165550190"), 1);
  ok("a duplicate test request never dispatches another reservation");
  const { saveSender } = require("../api/services/sms/settings");
  await saveSender({ labId: labA.id, actorId: actor.id, phoneNumber: "4165550111", displayName: a.displayName, visitLocation: "", enabled: true });
  fake.addInbound({ from: "+14165558888", to: "+14165550100", body: "STOP" }); await syncAll();
  await ingestInbound({ sid: "SMoldnumber", from: "+14165558889", to: "+14165550100", body: "stop" });
  assert.equal(await m.smsOptOut.count({ where: { activePhone: ["+14165558888", "+14165558889"] } }), 2);
  await assert.rejects(saveSender({ labId: labB.id, actorId: actor.id, phoneNumber: "4165550100", displayName: "Lab B", enabled: false }), { code: "PHONE_NUMBER_IN_USE" });
  await m.smsSender.update({ lastSyncAt: noon }, { where: {} }); ok("STOP to a lab's old number still counts");
  const { savePreferences } = require("../api/services/communication/familyPreferences");
  await v9.family.update({ AssignedLab: labA.id }); const other9 = { familyId: v9.family.id, actorId: actor.id, labId: labB.id, reason: "x" };
  await savePreferences({ ...other9, changes: { SmsDisabled: true } });
  await assert.rejects(savePreferences({ ...other9, changes: { SmsDisabled: false } }), { code: "FAMILY_WITH_OTHER_LAB" });
  await savePreferences({ ...other9, labId: labA.id, changes: { SmsDisabled: false } }); ok("another lab can stop texts to a family but not allow them");
  const gone = await m.smsMessage.findByPk(answer.id); await gone.update({ state: "sent", completedAt: null, twilioSid: "SMgone" });
  const v10 = await visit(labA); await m.smsSender.update({ lastSyncAt: noon }, { where: {} }); const last = await text(v10); await syncAll();
  assert.equal((await m.smsMessage.findByPk(last.id)).state, "delivered"); ok("one text Twilio cannot find does not hold up the rest");
  assert.equal((await fake.fetchMessage((await m.smsMessage.findByPk(last.id)).twilioSid)).body, "");
  ok("completed outbound messages are redacted in the provider");
  const { resetChangedPhone } = require("../api/services/communication/familyPreferences");
  for (const source of ["Phone", "CellPhone"]) {
    const before = await m.family.create({ NamePrimary: "Test", SmsPhoneSource: source, [source]: "4165550901" });
    const change = value => m.sequelize.transaction(transaction => resetChangedPhone({ before, after: { [source]: value }, actorId: actor.id, transaction }));
    assert.equal(await change("14165550901"), false);
    assert.equal(await change("4165550902"), true);
    await before.reload();
    assert(before.SmsDisabled);
    assert.equal(before.SmsPhoneSource, source);
  }
  ok("changed destinations pause SMS without silently switching phone fields");
  process.env.SMS_DAILY_MESSAGES = "1"; await assert.rejects(text(v9), { code: "DAILY_LIMIT" }); ok("the daily limit holds");
  console.log("ALL OK"); process.exit(0);
})().catch((error) => { console.error("FAILED", error); process.exit(1); });
