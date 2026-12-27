// Texting setup for the fake demo: one lab number for Labs A and B, an
// enrollment coverage rule, and a few families with confirmed future visits
// that can be texted. Runs at the end of reset.js, after seedFeatures, and
// goes through DRDB's own services where they exist.
const { Op } = require("sequelize");
const { saveRules } = require("../api/services/communication/enrollmentCoverage");
const { savePreferences } = require("../api/services/communication/familyPreferences");
const { blockNumber } = require("../api/services/sms/suppression");
const { normalizeCanadianPhone } = require("../api/services/sms/phone");

const SENDERS = [
  { email: "lab-a@example.org", phoneNumber: "+14165550100" },
  { email: "lab-b@example.org", phoneNumber: "+14165550200" },
];
const { BOOKING_TYPES } = require("../api/services/whatsapp/templates");
const fakeWhatsApp = require("./fakeWhatsApp");

async function seedTexts(model) {
  const labs = {};
  for (const { email } of SENDERS) {
    const lab = await model.lab.findOne({ where: { Email: email } });
    if (!lab) throw new Error(`Demo lab ${email} is missing; run scripts/seed_demo.js first.`);
    labs[email] = lab;
  }

  // One number per lab, ready to send from.
  for (const { email, phoneNumber } of SENDERS) {
    const lab = labs[email];
    const room = await model.testingRoom.findOne({ where: { FK_Lab: lab.id }, order: [["id", "ASC"]] });
    const values = {
      phoneNumber,
      messagingServiceSid: null,
      // "·" would force the shorter Unicode segments.
      displayName: `${lab.LabName.replace(" · ", " ")}, Demo University`,
      visitLocation: room?.name || "Psychology Building",
      enabled: true,
      lastSyncAt: new Date(),
      syncCursor: null,
      syncError: null,
    };
    const existing = await model.smsSender.findOne({ where: { labId: lab.id } });
    if (existing) await existing.update(values);
    else await model.smsSender.create({ labId: lab.id, ...values });
  }

  // WhatsApp: one fake Meta number per lab, with an approved template
  // chosen for every booking kind, from the same fake catalogue the demo
  // serves when staff pick templates in Settings.
  for (const { email } of SENDERS) {
    const lab = labs[email];
    const account = fakeWhatsApp.accounts.find((a) => a.labEmail === email);
    if (!account) throw new Error(`Fake WhatsApp account for ${email} is missing.`);
    const room = await model.testingRoom.findOne({ where: { FK_Lab: lab.id }, order: [["id", "ASC"]] });
    const values = {
      phoneNumberId: account.phoneNumberId,
      wabaId: account.wabaId,
      phoneNumber: account.phoneNumber,
      verifiedName: account.verifiedName,
      displayName: `${lab.LabName.replace(" · ", " ")}, Demo University`,
      visitLocation: room?.name || "Psychology Building",
      enabled: true,
      lastWebhookAt: new Date(),
    };
    const existing = await model.whatsappSender.findOne({ where: { labId: lab.id } });
    if (existing) await existing.update(values);
    else await model.whatsappSender.create({ labId: lab.id, ...values });
    for (const type of BOOKING_TYPES) {
      const template = fakeWhatsApp.templateFor(account.wabaId, type);
      if (!template) throw new Error(`Fake WhatsApp template for ${type} is missing.`);
      const bodyPart = template.components.find((c) => c.type === "BODY");
      const footerPart = template.components.find((c) => c.type === "FOOTER");
      const choice = {
        templateId: template.id, name: template.name, language: template.language,
        body: bodyPart?.text ?? null, footer: footerPart?.text ?? null,
        status: template.status, category: template.category, checkedAt: new Date(),
      };
      const saved = await model.whatsappTemplate.findOne({ where: { labId: lab.id, type } });
      if (saved) await saved.update(choice);
      else await model.whatsappTemplate.create({ labId: lab.id, type, ...choice });
    }
  }

  // Demo enrollment covers every family for the two demo labs, for the
  // purposes the schedule dialog and reminders use, on both channels.
  await saveRules([{
    id: "demo-enrollment",
    form: "Demo enrollment form",
    evidence: "Demo seed data",
    approvedOn: "2026-01-01",
    labs: SENDERS.map(({ email }) => labs[email].id),
    purposes: ["scheduling", "reminders", "replies"],
    channels: ["sms", "whatsapp"],
    allFamilies: true,
  }]);

  // Families with a confirmed future visit, Lab A first.
  const schedules = await model.schedule.findAll({
    where: { Status: "Confirmed", AppointmentTime: { [Op.gt]: new Date() } },
    order: [["AppointmentTime", "ASC"]],
  });
  const seen = new Set();
  const families = [];
  for (const schedule of schedules) {
    if (seen.has(schedule.FK_Family)) continue;
    seen.add(schedule.FK_Family);
    const family = await model.family.findByPk(schedule.FK_Family, { attributes: ["id", "AssignedLab"] });
    if (family) families.push(family);
  }
  families.sort((a, b) => (Number(a.AssignedLab) === labs["lab-a@example.org"].id ? 0 : 1) - (Number(b.AssignedLab) === labs["lab-a@example.org"].id ? 0 : 1));
  const chosen = families.slice(0, 6);
  if (!chosen.length) throw new Error("No confirmed future visits to text in the demo data.");

  const admin = await model.personnel.findOne({ where: { Email: "demo.admin@example.org" } });
  const actorId = admin?.id || (await model.personnel.findOne({ order: [["id", "ASC"]] }))?.id || null;

  // Valid 416-555-01xx cell numbers without dashes, to fit the 11-character field; the fourth and fifth families share one.
  const numbers = ["4165550101", "4165550102", "4165550103", "4165550104", "4165550104", "4165550105"];
  for (const [i, family] of chosen.entries()) {
    await family.update({ CellPhone: numbers[i] });
  }
  if (chosen[0]) {
    await savePreferences({ familyId: chosen[0].id, changes: { PreferredChannel: "text" }, actorId, labId: chosen[0].AssignedLab });
  }
  if (chosen[1]) {
    await savePreferences({ familyId: chosen[1].id, changes: { SmsDisabled: true }, actorId, labId: chosen[1].AssignedLab });
  }
  if (chosen[2]) {
    await blockNumber({
      phone: normalizeCanadianPhone(numbers[2]), labId: chosen[2].AssignedLab,
      source: "stop-keyword", providerEventId: `demo-stop-${chosen[2].id}`,
    });
  }
  return { senders: SENDERS.length, families: chosen.length };
}

module.exports = { seedTexts };
