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

// Keep the shared visits board available while any lab is working.
async function isLoginOnBreak(labId) {
  if (labId) return isHolidayMode(labId);
  const labs = await model.lab.findAll({ attributes: ['id'], raw: true });
  if (!labs.length) return false;
  const keys = labs.map(lab => key(lab.id));
  const paused = await model.systemSetting.count({
    where: { SettingKey: keys, SettingValue: 'true' },
  });
  return paused === keys.length;
}

module.exports = { isHolidayMode, setHolidayMode, isLoginOnBreak };
