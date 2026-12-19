// Adds time-offer and family-email-tracking scenarios to a database that
// scripts/seed_demo.js has already filled. Runs inside the demo process (fake
// Google installed), and goes through DRDB's own services wherever it can, so
// the rows look exactly like the ones the app produces.
const moment = require("moment-timezone");
const fake = require("./fakeGoogle");

const DAY = 24 * 3600 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fictional families for the scenarios. example.org addresses only.
const FAMILIES = [
  // key, parent, child, sex, ageMonths, study
  ["await", "Noor Haddad", "Layla", "F", 8, "A1"],
  ["chose", "Mateo Alvarez", "Gabi", "F", 9, "A1"],
  ["other", "Keiko Yamada", "Ren", "M", 7, "A2"],
  ["expired", "Dana Whitfield", "Owen", "M", 10, "A1"],
  ["withdrawn", "Sanjay Iyer", "Anika", "F", 6, "A2"],
  ["fresh", "Olga Petrova", "Mira", "F", 8, "A1"],
  ["mail1", "Chidi Okonjo", "Ada", "F", 9, "A1"],
  ["mail2", "Fiona Gallagher", "Rory", "M", 7, "A2"],
  ["mail3", "Tomasz Novak", "Kuba", "M", 11, "A1"],
  ["mail4", "Yara Mensah", "Esi", "F", 8, "A2"],
  ["mail5", "Isaac Brennan", "Theo", "M", 10, "A1"],
  ["mail6", "Lucia Ferreira", "Bia", "F", 6, "A2"],
];

// The scenario families and their Lab A schedules, with no Google calls.
// The real-Google demo uses these alone; the fake demo builds on them.
async function createScenarioSchedules(model) {
  const { getEffectiveTimezone } = require("../api/services/timezoneService");
  const labA = await model.lab.findOne({ where: { Email: "lab-a@example.org" } });
  const tz = await getEffectiveTimezone(labA.id);
  const people = Object.fromEntries((await model.personnel.findAll({ where: { FK_Lab: labA.id } }))
    .map((p) => [p.Email.split(".")[0].split("@")[0], p]));
  const admin = people.demo;
  const studies = Object.fromEntries((await model.study.findAll({ where: { FK_Lab: labA.id } }))
    .map((s) => [s.StudyName.startsWith("Eye") ? "A1" : s.StudyName.startsWith("Infant EEG") ? "A2" : "A3", s]));
  const today = moment.tz(tz).startOf("day");
  const weekday = (days, hour, minute = 0) => {
    const d = today.clone().add(days, "days");
    while ([0, 6].includes(d.day())) d.add(1, "day");
    return d.hour(hour).minute(minute);
  };

  // --- families and schedules ------------------------------------------------
  const fam = {};
  for (const [key, parent, childName, sex, months, studyKey] of FAMILIES) {
    const [first, last] = parent.toLowerCase().split(" ");
    const family = await model.family.create({
      NamePrimary: parent, Email: `${first}.${last}@example.org`, Phone: null,
      LanguagePrimary: "English", EnglishPercent: 100, RecruitmentMethod: "Hospital",
      AutismHistory: 0, TrainingSet: 0, NoMoreContact: 0, OnlineStudyOnly: 0,
      CreatedBy: admin.id, UpdatedBy: admin.id, AssignedLab: labA.id,
      Note: "Demo family for the time-offer and email-tracking walkthrough.",
    });
    const dob = today.clone().subtract(Math.round(months * 30.5), "days");
    const child = await model.child.create({
      Name: childName, Sex: sex, DoB: dob.format("YYYY-MM-DD"), Age: Math.round(months * 30.5),
      Language: "English", HomeLanguage: "English", IdWithinFamily: "a",
      VisionLoss: 0, HearingLoss: 0, PrematureBirth: 0, ASD: 0, Illness: 0,
      FK_Family: family.id, RecruitmentMethod: "Hospital", Gestation: 39, BirthWeight: 3400,
    });
    fam[key] = { family, child, study: studies[studyKey] };
  }

  async function schedule(key, { status, when = null, by }) {
    const f = fam[key];
    const row = await model.schedule.create({
      AppointmentTime: when ? when.toDate() : null, Status: status, Completed: 0,
      Reminded: 0, ThankYouEmail: 0, ScheduledBy: by.id, FK_Family: f.family.id,
    });
    const appointment = await model.appointment.create({
      FK_Study: f.study.id, FK_Child: f.child.id, FK_Schedule: row.id, FK_Family: f.family.id,
    });
    await model.experimenterAssignment.create({ FK_Experimenter: by.id, FK_Appointment: appointment.id });
    Object.assign(f, { schedule: row, appointment });
    return row;
  }

  // Offers need open TBD/Rescheduling schedules.
  await schedule("await", { status: "TBD", by: people.priya });
  await schedule("chose", { status: "TBD", by: people.jonah });
  await schedule("other", { status: "Rescheduling", by: people.priya });
  await schedule("expired", { status: "TBD", by: people.amara });
  await schedule("withdrawn", { status: "TBD", by: people.jonah });
  await schedule("fresh", { status: "TBD", by: people.priya });
  // Booked visits whose confirmation emails families answer.
  for (const [i, key] of ["mail1", "mail2", "mail3", "mail4", "mail5", "mail6"].entries()) {
    await schedule(key, { status: "Confirmed", when: weekday(2 + i, [9, 10, 11, 13, 14, 15][i]), by: [people.priya, people.jonah, people.amara][i % 3] });
  }
  return { labA, tz, people, admin, fam, weekday };
}

async function seedFeatures(model) {
  const { Op } = require("sequelize");
  const offers = require("../api/services/scheduleTimeOfferService");
  const tracking = require("../api/services/familyEmailTracking");
  const { sendLabEmail, getLabOAuth2Client } = require("../api/utils/emailUtil");
  const { labA, tz, people, admin, fam, weekday } = await createScenarioSchedules(model);

  // --- time offers -----------------------------------------------------------
  const auth = getLabOAuth2Client(labA.id);
  const requester = admin;
  const slotsFrom = (start) => [weekday(start, 10), weekday(start + 1, 13, 30), weekday(start + 2, 15)]
    .map((m) => m.format("YYYY-MM-DDTHH:mm"));

  async function offer(key, startDay) {
    const result = await offers.createOffer({
      scheduleId: fam[key].schedule.id, labId: labA.id, requester, slots: slotsFrom(startDay),
      durationMinutes: 60, requestId: require("crypto").randomUUID(), acceptRoomWarnings: true, auth,
    });
    fam[key].offer = await model.scheduleTimeOffer.findByPk(result.id ?? result.offer?.id ?? (await latestOffer(key)).id);
    return fam[key].offer;
  }
  const latestOffer = (key) => model.scheduleTimeOffer.findOne({ where: { FK_Schedule: fam[key].schedule.id }, order: [["id", "DESC"]] });

  // The email a researcher sends with the offer links (normally from the
  // Offer times dialog), tracked like any family email.
  async function sendTracked(key, subject, html, { daysAgo = 0 } = {}) {
    const f = fam[key];
    const result = await sendLabEmail(auth, {
      to: `${f.family.NamePrimary} <${f.family.Email}>`, from: `${labA.LabName} <${labA.Email}>`,
      subject, htmlBody: html, lab: labA,
      tracking: { appointmentIds: [f.appointment.id], actorId: requester.id },
    });
    const send = await model.familyEmailSend.findOne({ where: { messageId: result.data.id } });
    if (daysAgo) {
      const at = new Date(Date.now() - daysAgo * DAY);
      await model.sequelize.query("UPDATE FamilyEmailSend SET createdAt = ? WHERE id = ?", { replacements: [at, send.id] });
      fake.backdate(result.data.id, at.getTime());
    }
    return { messageId: result.data.id, sendAt: Date.now() - daysAgo * DAY };
  }
  const offerEmail = (o) => {
    const links = o.links || [];
    return `<p>Hi there,</p><p>Here are a few times for your visit. Click the one that suits you:</p><ul>` +
      links.map((l) => `<li><a href="${l.url}">${l.label}</a></li>`).join("") +
      `</ul><p>The lab will confirm by email.</p>`;
  };

  for (const [key, start] of [["await", 3], ["chose", 4], ["other", 5], ["expired", 6], ["withdrawn", 7]]) {
    const o = await offer(key, start);
    fam[key].mail = await sendTracked(key, "Choose a time for your visit", offerEmail(o));
  }
  // MySQL rounds createdAt to the second; answers must come after it.
  await sleep(1500);
  fake.submitResponse(fam.chose.offer.formId, { label: (await slotLabels(fam.chose.offer))[1] });
  const ids = fake.questionIds(fake.state.forms[fam.other.offer.formId]);
  fake.submitResponse(fam.other.offer.formId, {
    label: fake.NONE_LABEL,
    values: {
      [ids.date]: weekday(10, 9).day(6).format("YYYY-MM-DD"), [ids.from]: "09:00", [ids.to]: "12:00",
      [ids.notes]: "Weekdays don't work for us. A Saturday morning would be easiest.",
    },
  });
  await fam.expired.offer.update({ expiresAt: new Date(Date.now() - 60000) });
  await offers.withdrawOffer({ offerId: fam.withdrawn.offer.id, labId: labA.id, auth });
  await offers.pollAll();
  // The "chose" family also wrote back by email.
  fake.familyReply(fam.chose.mail.messageId, "parent", "I picked the second time in the form. Is parking free on campus?");

  async function slotLabels(o) {
    return (await model.scheduleTimeOfferSlot.findAll({ where: { offerId: o.id }, order: [["startAt", "ASC"]] })).map((s) => s.label);
  }

  // A busy room-calendar entry, so offering that time shows a conflict warning.
  const room = await model.testingRoom.findByPk(fam.fresh.study.FK_TestingRoom);
  const blockStart = weekday(3, 13);
  fake.addBlock({
    calendarId: room.calendarId, start: blockStart.toISOString(), end: blockStart.clone().add(2, "hours").toISOString(),
    summary: "Equipment maintenance",
  });

  // --- tracked confirmation emails and family replies ------------------------
  const confirm = (key) => {
    const when = moment(fam[key].schedule.AppointmentTime).tz(tz).format("dddd, MMMM D [at] h:mm A");
    return `<p>Your visit for ${fam[key].child.Name} is confirmed for <strong>${when}</strong>.</p><p>Reply to this email with any questions.</p>`;
  };
  const sent = {};
  for (const [key, daysAgo] of [["mail1", 3], ["mail2", 3], ["mail3", 2], ["mail4", 2], ["mail5", 1], ["mail6", 1]]) {
    sent[key] = await sendTracked(key, "Your visit to Lab A is confirmed", confirm(key), { daysAgo });
  }
  const minutesAfterSend = (key, hours) => Math.max(1, Math.round((Date.now() - (sent[key].sendAt + hours * 3600000)) / 60000));
  fake.familyReply(sent.mail1.messageId, "parent", "Thanks! Can my partner come along too? We'd also bring Ada's older brother.", minutesAfterSend("mail1", 5));
  fake.familyReply(sent.mail2.messageId, "parent", "Something came up at work. Could we move to the following week?", minutesAfterSend("mail2", 20));
  fake.familyReply(sent.mail3.messageId, "parent", "Where exactly is the Psychology Building? Which entrance should we use?", minutesAfterSend("mail3", 2));
  fake.familyReply(sent.mail3.messageId, "parent", "Never mind about the entrance, found it on the map. See you then!", minutesAfterSend("mail3", 6));
  fake.familyReply(sent.mail4.messageId, "bounce", null, minutesAfterSend("mail4", 0.1));
  fake.familyReply(sent.mail5.messageId, "auto", "I'm away until Monday with limited access to email.", minutesAfterSend("mail5", 0.2));
  fake.familyReply(sent.mail6.messageId, "other-address", "Hi, this is Bia's other parent. Please also copy me on visit emails.", minutesAfterSend("mail6", 3));
  fake.familyReply(fam.await.mail.messageId, "parent", "Do you have anything on a Friday afternoon instead?");

  await tracking.syncLab(labA.id);

  // Put a few replies into the states researchers leave them in.
  const replyFor = async (key) => model.familyEmailReply.findOne({
    where: { labId: labA.id, scheduleId: fam[key].schedule.id, kind: "parent", status: { [Op.ne]: "linked" } }, order: [["id", "ASC"]],
  });
  const act = async (reply, actor, action, changes, outcome) => {
    await reply.update(changes);
    await model.familyEmailEvent.create({ replyId: reply.id, actorId: actor.id, action, outcome });
  };
  const r2 = await replyFor("mail2");
  if (r2) await act(r2, people.priya, "claim", { status: "in-progress", assigneeId: people.priya.id });
  const r1 = await replyFor("mail1");
  if (r1) {
    await act(r1, admin, "claim", { status: "in-progress", assigneeId: admin.id });
    await act(r1, admin, "waiting", { status: "waiting" });
  }
  const rc = await replyFor("chose");
  if (rc) {
    await act(rc, people.jonah, "claim", { status: "in-progress", assigneeId: people.jonah.id });
    await act(rc, people.jonah, "resolved", { status: "resolved", outcome: "answered" }, "answered");
  }

  // A send Gmail never confirmed (the worker stopped mid-send), over an hour old.
  const pending = await model.familyEmailSend.create({
    labId: labA.id, account: labA.Email.toLowerCase(), reference: `<demo-uncertain-${Date.now()}@example.org>`,
    recipient: fam.fresh.family.Email, familyId: fam.fresh.family.id, scheduleId: fam.fresh.schedule.id,
    appointmentIds: [fam.fresh.appointment.id], actorId: admin.id, state: "pending",
  });
  await model.sequelize.query("UPDATE FamilyEmailSend SET createdAt = ? WHERE id = ?", {
    replacements: [new Date(Date.now() - 2 * 3600000), pending.id],
  });

  return {
    lab: labA, scheduleIds: Object.fromEntries(Object.entries(fam).map(([k, f]) => [k, f.schedule.id])),
    families: Object.fromEntries(Object.entries(fam).map(([k, f]) => [k, f.family.NamePrimary])),
  };
}

module.exports = { seedFeatures, createScenarioSchedules, FAMILIES };
