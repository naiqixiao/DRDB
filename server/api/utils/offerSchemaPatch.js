const { DataTypes } = require("sequelize");
const { hasColumn, isDuplicateColumn } = require("./schemaColumns");

// The mysql dialect returns table names as strings; the mariadb dialect returns
// { tableName, schema } for every database the user can see. Names may also
// differ in case (lower_case_table_names=1 on Linux).
function tableNames(tables, database) {
  const db = database && String(database).toLowerCase();
  return new Set(tables
    .filter((t) => !db || typeof t !== "object" || !t.schema || String(t.schema).toLowerCase() === db)
    .map((t) => String(t?.tableName ?? t).toLowerCase()));
}

// Sync adds missing indexes but cannot add columns to existing tables.
// Install their prerequisites before sync. Fresh installs use the models.
module.exports = async function patchOfferSchema(qi) {
  const tables = tableNames(await qi.showAllTables(), qi.sequelize?.config?.database);
  const exists = (table) => tables.has(table.toLowerCase());
  for (const [table, name, type] of [
    ["Schedule", "BookedDurationMinutes", DataTypes.INTEGER],
    ["ScheduleTimeOffer", "requestId", DataTypes.STRING(64)],
    ["ScheduleTimeOfferBookingCheck", "firstKnownState", DataTypes.STRING(16)],
    ["ScheduleTimeOfferBookingCheck", "everTaken", DataTypes.BOOLEAN],
    ["ScheduleTimeOffer", "familyNote", DataTypes.TEXT("medium")],
    ["ScheduleTimeOffer", "dateQuestionId", DataTypes.STRING(64)],
    ["ScheduleTimeOffer", "fromQuestionId", DataTypes.STRING(64)],
    ["ScheduleTimeOffer", "toQuestionId", DataTypes.STRING(64)],
    ["ScheduleTimeOffer", "holdState", DataTypes.STRING(16)],
    ["ScheduleTimeOffer", "holdCalendarId", DataTypes.STRING(255)],
    ["ScheduleTimeOffer", "holdError", DataTypes.STRING(255)],
    ["ScheduleTimeOfferSlot", "calendarEventId", DataTypes.STRING(255)],
  ]) {
    if (!exists(table)) continue;
    const columns = await qi.describeTable(table);
    if (hasColumn(columns, name)) continue;
    try {
      await qi.addColumn(table, name, { type, allowNull: true });
      console.log(`Patched ${table} table: added ${name}.`);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }
  if (!exists("ScheduleTimeOffer")) return;
  const indexes = await qi.showIndex("ScheduleTimeOffer");
  for (const index of indexes) {
    if (index.unique && index.fields.length === 1 && index.fields[0].attribute === "responseId") {
      await qi.removeIndex("ScheduleTimeOffer", index.name);
    }
  }
};
