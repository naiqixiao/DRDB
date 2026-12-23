const model = require("../models/DRDB");

// Per-lab switch for personalized email openings. On unless explicitly turned off.
const key = (labId) => `LabEmailOpenings_${labId}`;

async function isOpeningsEnabled(labId) {
  if (!labId) return true;
  const row = await model.systemSetting.findOne({ where: { SettingKey: key(labId) } });
  return row?.SettingValue !== "false";
}

// Study invitations have their own switch. Until a lab sets it, it follows the reminder switch.
const invitationKey = (labId) => `LabInvitationOpenings_${labId}`;

async function isInvitationOpeningsEnabled(labId) {
  if (!labId) return true;
  const row = await model.systemSetting.findOne({ where: { SettingKey: invitationKey(labId) } });
  return row ? row.SettingValue !== "false" : isOpeningsEnabled(labId);
}

async function setInvitationOpeningsEnabled(labId, enabled) {
  await model.systemSetting.upsert({ SettingKey: invitationKey(labId), SettingValue: String(enabled) });
}

async function setOpeningsEnabled(labId, enabled) {
  await model.systemSetting.upsert({ SettingKey: key(labId), SettingValue: String(enabled) });
}

module.exports = { isOpeningsEnabled, setOpeningsEnabled, isInvitationOpeningsEnabled, setInvitationOpeningsEnabled };
