const { DataTypes } = require("sequelize");
const { hasColumn, isDuplicateColumn } = require("./schemaColumns");

// Startup sync creates the text messaging tables; it does not add columns to
// existing tables. The defaults leave every family on email and never
// authorize a text by themselves.
const COLUMNS = [
  ["Family", "PreferredChannel", { type: DataTypes.STRING(8), allowNull: false, defaultValue: "email" }],
  ["Family", "SmsPhoneSource", { type: DataTypes.STRING(12), allowNull: false, defaultValue: "CellPhone" }],
  ["Family", "SmsDisabled", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
  ["Study", "TextSummary", { type: DataTypes.TEXT, allowNull: true }],
];

async function patchSmsSchema(queryInterface) {
  const tables = {};
  for (const [table, name, options] of COLUMNS) {
    tables[table] ||= await queryInterface.describeTable(table);
    if (hasColumn(tables[table], name)) continue;
    try {
      await queryInterface.addColumn(table, name, options);
      console.log(`Patched ${table} table: added ${name}.`);
    } catch (error) {
      if (isDuplicateColumn(error)) continue;
      throw new Error(`Could not add ${table}.${name}. Apply MySQL/migrate_sms.sql, then restart the backend. ${error.message}`);
    }
  }
}

module.exports = { patchSmsSchema };
