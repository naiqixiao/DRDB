const model = require("../../models/DRDB");
const { PHONE_SOURCES, smsNumber, contactRestrictions } = require("./contactPolicy");
const { coverageRule, loadRules } = require("./enrollmentCoverage");

const FIELDS = ["PreferredChannel", "SmsPhoneSource", "SmsDisabled"];
const DEFAULTS = { PreferredChannel: "default", SmsPhoneSource: "CellPhone", SmsDisabled: false };
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const truthy = value => value === true || Number(value) === 1;

const settingsOf = family => ({
  PreferredChannel: family.PreferredChannel || DEFAULTS.PreferredChannel,
  SmsPhoneSource: family.SmsPhoneSource || DEFAULTS.SmsPhoneSource,
  SmsDisabled: truthy(family.SmsDisabled),
});

/** These fields change only through savePreferences, so every change is recorded. */
function stripManagedFields(row) {
  if (row && typeof row === "object") for (const field of FIELDS) delete row[field];
  return row;
}

function validate(changes) {
  const entries = Object.entries(changes || {});
  if (!entries.length || entries.some(([field]) => !FIELDS.includes(field))) fail(400, "INVALID_PREFERENCE", "Choose a communication preference to change.");
  if ("PreferredChannel" in changes && !["default", "email", "text", "whatsapp"].includes(changes.PreferredChannel)) fail(400, "INVALID_PREFERENCE", "Choose No preference, Email, Text or WhatsApp.");
  if ("SmsPhoneSource" in changes && !PHONE_SOURCES.includes(changes.SmsPhoneSource)) fail(400, "INVALID_PREFERENCE", "Choose one of the saved phone numbers.");
  if ("SmsDisabled" in changes && typeof changes.SmsDisabled !== "boolean") fail(400, "INVALID_PREFERENCE", "Choose whether the family accepts texts.");
}

async function record(family, previous, next, { actorId, source, reason, originalFamilyId }, transaction) {
  await model.communicationPreferenceEvent.create({
    familyId: family.id, originalFamilyId: originalFamilyId ?? family.id, actorId: actorId || null, source,
    previousValue: JSON.stringify(previous), newValue: JSON.stringify(next), reason: reason ? String(reason).trim().slice(0, 255) : null,
  }, { transaction });
}

/** Save a preference change with its history. It never grants permission or clears a number block. */
async function savePreferences({ familyId, changes, actorId, reason, labId }) {
  validate(changes);
  return model.sequelize.transaction(async (transaction) => {
    const family = await model.family.findOne({ where: { id: familyId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!family) fail(404, "FAMILY_NOT_FOUND", "Family not found.");
    if (contactRestrictions(family).includes("TRAINING_FAMILY")) fail(409, "TRAINING_FAMILY", "Practice families have no text settings.");
    const before = settingsOf(family);
    const changed = Object.fromEntries(Object.entries(changes).filter(([field, value]) => before[field] !== value));
    if (!Object.keys(changed).length) return before;
    // Any lab can pass on a request to stop. Only the lab working with the family can loosen it.
    const loosens = changed.SmsDisabled === false || changed.SmsPhoneSource || changed.PreferredChannel === "text" || changed.PreferredChannel === "whatsapp" || changed.PreferredChannel === "default";
    if (loosens && labId && family.AssignedLab && Number(family.AssignedLab) !== Number(labId)) {
      fail(403, "FAMILY_WITH_OTHER_LAB", "Another lab is working with this family. Only that lab can make this change.");
    }
    const text = typeof reason === "string" ? reason.trim() : "";
    if (changed.SmsDisabled === false && !text) fail(400, "REASON_REQUIRED", "Record how the family agreed to receive texts again.");
    if (changed.SmsPhoneSource === "Phone" && !text) fail(400, "REASON_REQUIRED", "Record how this number was confirmed as the family's mobile number.");
    if (changed.SmsPhoneSource && !smsNumber({ ...family.toJSON(), ...changed }).phone) fail(400, "INVALID_NUMBER", "That field does not hold a Canadian number DRDB can text.");
    await family.update(changed, { transaction });
    const after = { ...before, ...changed };
    const pick = settings => Object.fromEntries(Object.keys(changed).map(field => [field, settings[field]]));
    await record(family, pick(before), pick(after), { actorId, source: "staff", reason: text }, transaction);
    return after;
  });
}

// Keep the selected field and pause texting until the replacement is verified.
// Switching fields automatically could send the next text to someone else.
async function resetChangedPhone({ before, after, actorId, transaction }) {
  const { source, phone } = smsNumber(before);
  if (!(source in after) || truthy(before.SmsDisabled)) return false;
  const replacement = smsNumber({ SmsPhoneSource: source, [source]: after[source] });
  if (phone === replacement.phone) return false;
  await model.family.update({ SmsDisabled: true }, { where: { id: before.id }, transaction });
  await record(before, { SmsDisabled: false }, { SmsDisabled: true },
    { actorId, source: "phone-change", reason: "Verify the new text number before resuming texts." }, transaction);
  return true;
}

/**
 * Carry text history, evidence and restrictions to the family that remains.
 * Call inside the merge transaction, with the families locked, before the others are deleted.
 */
async function mergeFamilies({ primary, secondaries, actorId, transaction }) {
  const all = [primary, ...secondaries];
  const ids = secondaries.map(family => family.id);
  const rules = await loadRules(transaction);
  const settings = all.map(settingsOf);
  const differs = values => new Set(values).size > 1;
  const conflicts = [];
  if (FIELDS.some(field => differs(settings.map(row => row[field])))) conflicts.push("preferences");
  if (differs(all.map(family => smsNumber(family)).filter(({ present }) => present).map(({ phone }) => phone))) conflicts.push("numbers");
  if (differs(all.map(family => coverageRule(rules, family)?.id ?? null))) conflicts.push("enrollment evidence");

  // Keep a non-email channel only when every merged family already has the same one.
  const preferred = settings.map(row => row.PreferredChannel);
  const next = {
    PreferredChannel: preferred.every(value => value === preferred[0]) && preferred[0] !== "email" ? preferred[0] : "email",
    SmsPhoneSource: settings[0].SmsPhoneSource,
    // Conflicting records stay off texts until someone reviews them.
    SmsDisabled: conflicts.length > 0 || settings.some(row => row.SmsDisabled),
  };
  const noContact = all.some(family => truthy(family.NoMoreContact));
  await model.family.update({ ...next, ...(noContact ? { NoMoreContact: 1 } : {}) }, { where: { id: primary.id }, transaction });

  for (const table of [model.communicationPreferenceEvent, model.smsMessage, model.smsConversation]) {
    await table.update({ familyId: primary.id }, { where: { familyId: ids }, transaction, silent: true });
  }
  for (const [index, family] of all.entries()) {
    await record(primary, {
      ...settings[index], NoMoreContact: truthy(family.NoMoreContact),
      RecruitmentMethod: family.RecruitmentMethod ?? null, enrolledAt: family.createdAt ?? null,
    }, next, {
      actorId, source: "merge", originalFamilyId: family.id,
      reason: conflicts.length ? `Texts paused for review: different ${conflicts.join(", ")}.` : "Families merged.",
    }, transaction);
  }
  return { conflicts, ...next };
}

module.exports = { FIELDS, settingsOf, stripManagedFields, savePreferences, resetChangedPhone, mergeFamilies };
