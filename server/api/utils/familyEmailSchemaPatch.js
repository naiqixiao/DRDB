const { hasColumn, isDuplicateColumn } = require("./schemaColumns");
const { DataTypes } = require("sequelize");

// Columns added after the first reply-tracking pilot build. Startup sync
// creates missing tables but does not add columns to existing ones.
const COLUMNS = [
  ["FamilyEmailSend", "sentReference", { type: DataTypes.STRING(255), allowNull: true }],
  ["FamilyEmailSend", "resolvedBy", { type: DataTypes.INTEGER, allowNull: true }],
  ["FamilyEmailReply", "parentId", { type: DataTypes.INTEGER, allowNull: true }],
  ["FamilyEmailReply", "followUp", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
  ["FamilyEmailReply", "lastReplyAt", { type: DataTypes.DATE, allowNull: true }],
  ["FamilyEmailEvent", "targetId", { type: DataTypes.INTEGER, allowNull: true }],
];

async function patchFamilyEmailTrackingSchema(queryInterface) {
  const tables = {};
  for (const [table, name, options] of COLUMNS) {
    tables[table] ||= await queryInterface.describeTable(table);
    if (hasColumn(tables[table], name)) continue;
    try {
      await queryInterface.addColumn(table, name, options);
      console.log(`Patched ${table} table: added ${name}.`);
    } catch (error) {
      if (isDuplicateColumn(error)) continue;
      throw new Error(`Could not add ${table}.${name}. Apply MySQL/migrate_family_email_tracking.sql, then restart the backend. ${error.message}`);
    }
  }
}

module.exports = { patchFamilyEmailTrackingSchema };
