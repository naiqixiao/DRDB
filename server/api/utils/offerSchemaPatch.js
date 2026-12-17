const { DataTypes } = require("sequelize");

// Sync adds missing indexes but cannot add columns to existing tables.
// Install their prerequisites before sync. Fresh installs use the models.
module.exports = async function patchOfferSchema(qi) {
  const tables = await qi.showAllTables();
  for (const [table, name, type] of [
    ["Schedule", "BookedDurationMinutes", DataTypes.INTEGER],
    ["ScheduleTimeOffer", "requestId", DataTypes.STRING(64)],
    ["ScheduleTimeOfferBookingCheck", "firstKnownState", DataTypes.STRING(16)],
    ["ScheduleTimeOfferBookingCheck", "everTaken", DataTypes.BOOLEAN],
  ]) {
    if (!tables.includes(table)) continue;
    const columns = await qi.describeTable(table);
    if (!columns[name]) await qi.addColumn(table, name, { type, allowNull: true });
  }
  if (!tables.includes("ScheduleTimeOffer")) return;
  const indexes = await qi.showIndex("ScheduleTimeOffer");
  for (const index of indexes) {
    if (index.unique && index.fields.length === 1 && index.fields[0].attribute === "responseId") {
      await qi.removeIndex("ScheduleTimeOffer", index.name);
    }
  }
};
