const model = require('../models/DRDB');

const key = labId => `LabHolidayMode_${labId}`;

// Read at execution time so other scheduler processes see changes without a restart.
async function isHolidayMode(labId) {
  const row = await model.systemSetting.findOne({ where: { SettingKey: key(labId) } });
  return row?.SettingValue === 'true';
}

async function setHolidayMode(labId, enabled) {
  await model.systemSetting.upsert({ SettingKey: key(labId), SettingValue: String(enabled) });
}

module.exports = { isHolidayMode, setHolidayMode };
