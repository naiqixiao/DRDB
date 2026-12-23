const { randomUUID } = require("crypto");
const { systemSetting } = require("../models/DRDB");
const DAY = 86400000;
const LEASE = 10 * 60 * 1000;

// Store only event identifiers and delivery timestamps, never prose, names or DOBs.
function nextHistory(history, event, now) {
  const next = { ...history, last: now };
  if (event.id.startsWith("birthday")) {
    // One wish per child across the early, same-day and belated windows.
    if (!event.child) return null;
    const birthdays = { ...history.birthdays };
    for (const key of Object.keys(birthdays)) if (now - birthdays[key] >= 15 * DAY) delete birthdays[key];
    if (birthdays[event.child]) return null;
    birthdays[event.child] = now;
    next.birthdays = birthdays;
  } else if (event.id === "familyFirstVisit") {
    if (history.welcomed) return null;
    next.welcomed = true;
  } else if (event.id === "familyLongTimeNoSee") {
    if (!event.visit || history.returnVisit === event.visit) return null;
    next.returnVisit = event.visit;
  } else {
    if (history.last && now - history.last < Number(process.env.AI_OPENING_SEASONAL_DAYS || 30) * DAY) return null;
    if (event.id === "familyLoyal") {
      if (history.thanked && now - history.thanked < Number(process.env.AI_OPENING_THANKS_DAYS || 90) * DAY) return null;
      next.thanked = now;
    }
  }
  return next;
}

const historyKey = (labId, familyId) => `OpeningHistory_${labId}_${familyId}`;

// Whether an opening may be drafted now. Reads only: a draft may never be sent.
async function openingAllowed(labId, familyId, event) {
  const row = await systemSetting.findOne({ where: { SettingKey: historyKey(labId, familyId) } });
  const parsed = JSON.parse(row?.SettingValue || "{}");
  // A reservation leased to another send already claims this opening.
  if (parsed.pending?.until > Date.now()) return false;
  const { pending, ...history } = parsed;
  return Boolean(nextHistory(history, event, Date.now()));
}

// Serialize competing workers without keeping a database transaction open over Gmail.
async function reserveOpening(labId, familyId, event) {
  const SettingKey = historyKey(labId, familyId);
  const [row] = await systemSetting.findOrCreate({ where: { SettingKey }, defaults: { SettingValue: "{}" } });
  const previous = row.SettingValue;
  const { pending, ...history } = JSON.parse(previous);
  const now = Date.now();
  if (pending?.until > now) return null;
  const next = nextHistory(history, event, now);
  if (!next) return null;
  const reserved = JSON.stringify({ ...history, pending: { token: randomUUID(), until: now + LEASE } });
  const swap = async (from, to) => {
    const [changed] = await systemSetting.update({ SettingValue: to }, { where: { SettingKey, SettingValue: from } });
    return changed === 1;
  };
  if (!await swap(previous, reserved)) return null;
  let accepted = false;
  return {
    async afterAccept() {
      accepted = true;
      if (!await swap(reserved, JSON.stringify(next))) console.warn("Opening reservation expired before acceptance");
    },
    async release() {
      if (!accepted) await swap(reserved, JSON.stringify(history));
    },
  };
}

module.exports = { nextHistory, openingAllowed, reserveOpening };
