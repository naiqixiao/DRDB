const moment = require("moment-timezone");
const model = require("../../models/DRDB");
const { normalizeCanadianPhone, maskPhone } = require("../sms/phone");
const { coverageProblem, loadRules, PURPOSES } = require("./enrollmentCoverage");
const { resolvePurpose } = require("./bookingContext");
const { getEffectiveTimezone } = require("../timezoneService");

// One place decides whether a family may be contacted and whether a text is
// allowed. Every reason is a code, so screens, sends and tests agree.
const REASONS = {
  FAMILY_NOT_FOUND: "This family no longer exists.",
  TRAINING_FAMILY: "Practice families are never contacted.",
  NO_CONTACT: "This family asked not to be contacted.",
  SMS_OFF: "Text messaging is turned off.",
  WEBHOOK_MISSING: "Set up signed Twilio webhooks before texting families.",
  LAB_OFF: "Text messaging is not set up for this lab.",
  SYNC_STALE: "Texting is paused until opt-outs have been checked.",
  COVERAGE_UNKNOWN: "It is not confirmed that this family's enrollment covers texts.",
  COVERAGE_LAB: "This family's enrollment does not cover texts from this lab.",
  COVERAGE_PURPOSE: "This family's enrollment does not cover this kind of text.",
  FAMILY_DECLINED: "This family asked not to receive texts.",
  NO_NUMBER: "There is no phone number to text.",
  INVALID_NUMBER: "The saved number is not a Canadian number DRDB can text.",
  TEST_ONLY: "Texting is in testing. Only the approved test numbers can receive texts.",
  NUMBER_BLOCKED: "This number opted out of texts.",
  SENDER_BLOCKED: "This number blocked texts from this lab.",
  NEXT_CONTACT_DATE: "This family asked to be contacted later.",
  QUIET_HOURS: "Texts are sent between 9:00 AM and 8:00 PM.",
  WHATSAPP_OFF: "WhatsApp is turned off.",
  WHATSAPP_LAB_OFF: "WhatsApp is not set up for this lab.",
  WHATSAPP_WEBHOOK_MISSING: "Set up the WhatsApp webhook before messaging families.",
  WHATSAPP_WEBHOOK_UNPROVEN: "No webhook has been received from Meta for this lab number yet.",
  WHATSAPP_TEST_ONLY: "WhatsApp is in testing. Only the approved test numbers can receive messages.",
  WHATSAPP_TEMPLATE_MISSING: "No WhatsApp template is chosen for this kind of message.",
  WHATSAPP_TEMPLATE_UNUSABLE: "The chosen WhatsApp template is no longer usable.",
  COVERAGE_CHANNEL: "This family's enrollment does not cover this channel.",
};

const SYNC_MAX_AGE_MS = 20 * 60 * 1000;
const START_HOUR = 9;
const END_HOUR = 20;
const PHONE_SOURCES = ["CellPhone", "Phone"];
const FAMILY_FIELDS = ["id", "Phone", "CellPhone", "PreferredChannel", "SmsPhoneSource", "SmsDisabled", "NoMoreContact",
  "NextContactDate", "RecruitmentMethod", "TrainingSet", "TrainingSessionId", "createdAt"];

const config = require("../sms/config");
const { recipientAllowed } = config;
const whatsappConfig = require("../whatsapp/config");
const whatsappClient = require("../whatsapp/whatsappClient");

const smsEnabled = () => process.env.SMS_ENABLED === "true";
const whatsappEnabled = () => process.env.WHATSAPP_ENABLED === "true";
const truthy = value => value === true || Number(value) === 1;

/** Restrictions on every channel, including asking staff to phone. */
function contactRestrictions(family) {
  if (!family) return ["FAMILY_NOT_FOUND"];
  const reasons = [];
  if (truthy(family.TrainingSet) || family.TrainingSessionId != null) reasons.push("TRAINING_FAMILY");
  if (truthy(family.NoMoreContact)) reasons.push("NO_CONTACT");
  return reasons;
}

/** What a message is for, decided from its type and the saved booking, never by the browser. */
function smsPurpose(type, schedule, { automated = false } = {}) {
  if (type === "Reply") return "replies";
  const purpose = resolvePurpose(type, schedule);
  if (purpose === "appointment") return automated ? "reminders" : "scheduling";
  return purpose === "rescheduling" ? "scheduling" : purpose;
}

/** The number a text would go to. Never falls back from one field to the other. */
function smsNumber(family) {
  const source = PHONE_SOURCES.includes(family?.SmsPhoneSource) ? family.SmsPhoneSource : "CellPhone";
  const raw = String(family?.[source] ?? "").trim();
  return { source, present: Boolean(raw), phone: raw ? normalizeCanadianPhone(raw) : null };
}

function withinTextingHours(now, timeZone) {
  const hour = moment.tz(now, timeZone).hour();
  return hour >= START_HOUR && hour < END_HOUR;
}

/**
 * Every reason this message may not be sent now; empty means it may.
 * Only the last two rules can be overridden, and only as the plan allows.
 * Shared rules (contact restrictions, coverage, SmsDisabled, number, STOP,
 * next contact date, quiet hours) apply to both channels; WhatsApp has no
 * sync-staleness or per-sender block rule and has webhook/template rules.
 */
function smsProblems({ family, labId, purpose, sender, otherSenders = [], rules, numberBlocked, senderBlocked, enabled, now, timeZone, recipientAllowed, webhookMissing,
  channel = "sms", webhookUnproven, templateMissing, templateUnusable, templateProblem,
  overrideNextContact = false, overrideQuietHours = false }) {
  if (!PURPOSES.includes(purpose)) throw new Error("Unknown text message purpose.");
  if (channel !== "sms" && channel !== "whatsapp") throw new Error("Unknown channel.");
  if (!family) return ["FAMILY_NOT_FOUND"];
  const reasons = contactRestrictions(family);
  const add = (when, code) => { if (when) reasons.push(code); };
  if (channel === "whatsapp") {
    add(!enabled, "WHATSAPP_OFF");
    add(webhookMissing, "WHATSAPP_WEBHOOK_MISSING");
    if (!sender || !truthy(sender.enabled)) reasons.push("WHATSAPP_LAB_OFF");
    else add(webhookUnproven, "WHATSAPP_WEBHOOK_UNPROVEN");
  } else {
    add(!enabled, "SMS_OFF");
    add(webhookMissing, "WEBHOOK_MISSING");
    if (!sender || !truthy(sender.enabled)) reasons.push("LAB_OFF");
    else {
      // STOP applies across labs. A disabled sender can still receive withdrawals.
      const stale = row => row.syncError || !row.lastSyncAt || !Number.isFinite(+new Date(row.lastSyncAt)) ||
        +now - +new Date(row.lastSyncAt) > SYNC_MAX_AGE_MS;
      add(stale(sender) || otherSenders.some(stale), "SYNC_STALE");
    }
  }
  const coverage = coverageProblem(rules, family, labId, purpose, channel);
  add(coverage, coverage);
  add(truthy(family.SmsDisabled), "FAMILY_DECLINED");
  const { present, phone } = smsNumber(family);
  add(!present, "NO_NUMBER");
  add(present && !phone, "INVALID_NUMBER");
  if (channel === "whatsapp") {
    add(phone && recipientAllowed && !recipientAllowed(phone), "WHATSAPP_TEST_ONLY");
    add(numberBlocked, "NUMBER_BLOCKED");
    add(templateProblem === "missing" || templateMissing, "WHATSAPP_TEMPLATE_MISSING");
    add(templateProblem === "unusable" || templateUnusable, "WHATSAPP_TEMPLATE_UNUSABLE");
  } else {
    add(phone && recipientAllowed && !recipientAllowed(phone), "TEST_ONLY");
    add(numberBlocked, "NUMBER_BLOCKED");
    add(senderBlocked, "SENDER_BLOCKED");
  }
  const today = moment.tz(now, timeZone).format("YYYY-MM-DD");
  add(purpose === "recruitment" && !overrideNextContact && family.NextContactDate && String(family.NextContactDate) > today, "NEXT_CONTACT_DATE");
  add(!(overrideQuietHours && purpose === "replies") && !withinTextingHours(now, timeZone), "QUIET_HOURS");
  return reasons;
}

const locked = transaction => transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};

/** Load the current records. Pass a transaction to check under lock just before sending. */
async function loadSmsFacts({ familyId, labId, transaction, channel = "sms" }) {
  if (channel !== "sms" && channel !== "whatsapp") throw new Error("Unknown channel.");
  const family = await model.family.findOne({ where: { id: familyId }, attributes: FAMILY_FIELDS, ...locked(transaction) });
  const { phone } = smsNumber(family);
  if (channel === "whatsapp") {
    const sender = await model.whatsappSender.findOne({ where: { labId }, ...locked(transaction) });
    const [rules, block, timeZone] = await Promise.all([
      loadRules(transaction),
      phone ? model.smsOptOut.findOne({ where: { activePhone: phone }, ...locked(transaction) }) : null,
      getEffectiveTimezone(labId),
    ]);
    return {
      family, sender, otherSenders: [], channel, labId: Number(labId), rules, block, timeZone,
      numberBlocked: Boolean(block), senderBlocked: false, enabled: whatsappEnabled(),
      webhookMissing: !whatsappClient.usingFake() && !whatsappConfig.webhookReady(),
      webhookUnproven: whatsappConfig.familySending() && Boolean(sender && truthy(sender.enabled) && !sender.lastWebhookAt),
      recipientAllowed: whatsappConfig.recipientAllowed,
    };
  }
  const sender = await model.smsSender.findOne({ where: { labId }, ...locked(transaction) });
  const otherSenders = sender ? (await model.smsSender.findAll({
    attributes: ["id", "lastSyncAt", "syncError"], transaction,
  })).filter(row => row.id !== sender.id) : [];
  const [rules, block, senderBlock, timeZone] = await Promise.all([
    loadRules(transaction),
    phone ? model.smsOptOut.findOne({ where: { activePhone: phone }, ...locked(transaction) }) : null,
    phone && sender ? model.smsSenderBlock.findOne({ where: { senderId: sender.id, phone, status: "blocked" }, ...locked(transaction) }) : null,
    getEffectiveTimezone(labId),
  ]);
  return {
    family, sender, otherSenders, channel, labId: Number(labId), rules, block, timeZone,
    numberBlocked: Boolean(block), senderBlocked: Boolean(senderBlock), enabled: smsEnabled(),
    webhookMissing: config.familySending() && !config.webhookReady(), recipientAllowed,
  };
}

async function checkSms({ familyId, labId, purpose, now = new Date(), transaction, overrideNextContact, overrideQuietHours, channel = "sms", templateMissing, templateUnusable, templateProblem }) {
  const facts = await loadSmsFacts({ familyId, labId, transaction, channel });
  const reasons = smsProblems({ ...facts, purpose, now, channel, templateMissing, templateUnusable, templateProblem, overrideNextContact, overrideQuietHours });
  const { phone } = smsNumber(facts.family);
  return { eligible: !reasons.length, reasons, phone, maskedPhone: phone ? maskPhone(phone) : null, facts };
}

module.exports = {
  REASONS, PHONE_SOURCES, FAMILY_FIELDS, SYNC_MAX_AGE_MS, smsEnabled, whatsappEnabled, contactRestrictions, smsPurpose, smsNumber,
  withinTextingHours, smsProblems, loadSmsFacts, checkSms,
};
