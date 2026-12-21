const model = require("../models/DRDB");

// Per-lab switch for personalized email openings. On unless explicitly turned off.
const key = (labId) => `LabEmailOpenings_${labId}`;

async function isOpeningsEnabled(labId) {
  if (!labId) return true;
  const row = await model.systemSetting.findOne({ where: { SettingKey: key(labId) } });
  return row?.SettingValue !== "false";
}

async function setOpeningsEnabled(labId, enabled) {
  await model.systemSetting.upsert({ SettingKey: key(labId), SettingValue: String(enabled) });
}

module.exports = { isOpeningsEnabled, setOpeningsEnabled };
