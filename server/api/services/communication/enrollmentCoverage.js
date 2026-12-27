const model = require("../../models/DRDB");

// Which enrollment forms cover texting, for which labs and purposes. The rules
// come from the ethics and privacy review and are entered by an Admin. With no
// rules, or when a family fits no rule or more than one, coverage is unknown
// and DRDB does not text the family.
const SETTING_KEY = "SmsEnrollmentCoverage";
const PURPOSES = ["recruitment", "scheduling", "reminders", "replies", "completion"];
const FIELDS = ["id", "form", "evidence", "approvedOn", "labs", "purposes", "recruitmentMethods", "enrolledFrom", "enrolledTo", "allFamilies", "channels"];

const invalid = message => { throw Object.assign(new Error(message), { status: 400, code: "INVALID_COVERAGE" }); };
const isDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const isText = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const isList = (value, check) => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(check);

function parseRules(input) {
  if (!Array.isArray(input) || input.length > 50) invalid("Enter a list of enrollment coverage rules.");
  const ids = new Set();
  return input.map((rule) => {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) invalid("Each coverage rule must be an object.");
    const unknown = Object.keys(rule).find(field => !FIELDS.includes(field));
    if (unknown) invalid(`Unknown coverage field: ${unknown.slice(0, 40)}.`);
    if (!isText(rule.id, 40) || ids.has(rule.id)) invalid("Each coverage rule needs its own ID.");
    ids.add(rule.id);
    if (!isText(rule.form, 120)) invalid(`Rule ${rule.id}: name the approved enrollment form and version.`);
    if (!isText(rule.evidence, 500)) invalid(`Rule ${rule.id}: say where the enrollment evidence is kept.`);
    if (!isDay(rule.approvedOn)) invalid(`Rule ${rule.id}: enter the approval date.`);
    if (!isList(rule.labs, value => Number.isSafeInteger(value) && value > 0)) invalid(`Rule ${rule.id}: list the participating labs.`);
    if (!isList(rule.purposes, value => PURPOSES.includes(value))) invalid(`Rule ${rule.id}: choose the approved purposes.`);
    // Absent means texts only: approval for texts does not cover sending data to Meta.
    if (rule.channels !== undefined && !isList(rule.channels, value => ["sms", "whatsapp"].includes(value))) invalid(`Rule ${rule.id}: choose the approved channels.`);
    if (rule.recruitmentMethods !== undefined && !isList(rule.recruitmentMethods, value => isText(value, 100))) invalid(`Rule ${rule.id}: check the recruitment methods.`);
    for (const field of ["enrolledFrom", "enrolledTo"]) {
      if (rule[field] !== undefined && !isDay(rule[field])) invalid(`Rule ${rule.id}: check the enrollment dates.`);
    }
    if (rule.enrolledFrom && rule.enrolledTo && rule.enrolledFrom > rule.enrolledTo) invalid(`Rule ${rule.id}: the enrollment dates are reversed.`);
    const narrowed = rule.recruitmentMethods || rule.enrolledFrom || rule.enrolledTo;
    // Covering everyone must be a deliberate statement, never a forgotten filter.
    if (rule.allFamilies !== undefined && rule.allFamilies !== true) invalid(`Rule ${rule.id}: allFamilies can only be true.`);
    if (Boolean(rule.allFamilies) === Boolean(narrowed)) invalid(`Rule ${rule.id}: either describe the families it covers or set allFamilies.`);
    return { ...rule };
  });
}

const enrolledDay = family => {
  const time = family.createdAt ? new Date(family.createdAt) : null;
  return time && !Number.isNaN(+time) ? time.toISOString().slice(0, 10) : null;
};

function matches(rule, family) {
  if (rule.allFamilies) return true;
  if (rule.recruitmentMethods && !rule.recruitmentMethods.includes(family.RecruitmentMethod)) return false;
  const day = enrolledDay(family);
  if ((rule.enrolledFrom || rule.enrolledTo) && !day) return false;
  if (rule.enrolledFrom && day < rule.enrolledFrom) return false;
  return !(rule.enrolledTo && day > rule.enrolledTo);
}

/** null when covered, otherwise the reason it is not. */
function coverageProblem(rules, family, labId, purpose, channel = "sms") {
  const found = (rules || []).filter(rule => matches(rule, family));
  if (found.length !== 1) return "COVERAGE_UNKNOWN";
  if (!found[0].labs.includes(Number(labId))) return "COVERAGE_LAB";
  if (!found[0].purposes.includes(purpose)) return "COVERAGE_PURPOSE";
  return (found[0].channels || ["sms"]).includes(channel) ? null : "COVERAGE_CHANNEL";
}

const coverageRule = (rules, family) => {
  const found = (rules || []).filter(rule => matches(rule, family));
  return found.length === 1 ? found[0] : null;
};

// A missing or damaged setting covers nobody.
async function loadRules(transaction) {
  const row = await model.systemSetting.findOne({ where: { SettingKey: SETTING_KEY }, transaction });
  if (!row?.SettingValue) return [];
  try {
    return parseRules(JSON.parse(row.SettingValue));
  } catch {
    console.warn("Text messaging coverage rules are invalid. Texting stays off.");
    return [];
  }
}

async function saveRules(input) {
  const rules = parseRules(input);
  const labs = [...new Set(rules.flatMap(rule => rule.labs))];
  if (labs.length && await model.lab.count({ where: { id: labs } }) !== labs.length) invalid("A coverage rule names a lab that does not exist.");
  await model.systemSetting.upsert({ SettingKey: SETTING_KEY, SettingValue: JSON.stringify(rules) });
  return rules;
}

module.exports = { SETTING_KEY, PURPOSES, parseRules, coverageProblem, coverageRule, loadRules, saveRules };
