const METHODS = ["email", "text", "whatsapp"];

async function defaultContactMethod(settings, labId) {
  const row = await settings.findOne({ where: { SettingKey: `LabSettings_${labId}` }, attributes: ["SettingValue"] });
  if (!row?.SettingValue) return "email";
  try {
    const method = JSON.parse(row.SettingValue)?.defaultContactMethod;
    return METHODS.includes(method) ? method : "email";
  } catch {
    return "email";
  }
}

module.exports = { METHODS, defaultContactMethod };
