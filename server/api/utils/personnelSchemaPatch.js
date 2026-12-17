const { hasColumn, isDuplicateColumn } = require("./schemaColumns");
const { DataTypes } = require("sequelize");

// LastLogin backs the nightly auto-retire job. Startup sync creates missing
// tables but does not add columns to existing ones.
//
// Accounts predating this column keep LastLogin = NULL and are exempt from
// auto-retirement until their owner logs in once. Backfilling with createdAt
// or updatedAt would misread long-lived records that were simply never edited
// as dormant and retire actively logging-in staff on the very first run.
async function patchPersonnelLastLoginSchema(queryInterface) {
  const columns = await queryInterface.describeTable("Personnel");
  if (hasColumn(columns, "LastLogin")) return;

  try {
    await queryInterface.addColumn("Personnel", "LastLogin", {
      type: DataTypes.DATE,
      allowNull: true,
    });
    console.log("Patched legacy Personnel table: added LastLogin.");
  } catch (error) {
    if (isDuplicateColumn(error)) return;
    throw new Error(
      `Could not add Personnel.LastLogin. Apply MySQL/migrate_personnel_last_login.sql to the application database, then restart the backend. ${error.message}`
    );
  }
}

module.exports = { patchPersonnelLastLoginSchema };
