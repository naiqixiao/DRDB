const { hasColumn, isDuplicateColumn } = require("./schemaColumns");
const { DataTypes } = require("sequelize");

const SQL_FILE = "MySQL/migrate_schedule_closure.sql";

// Keep in step with Schedule.Status in SequelizeAuto/Schedule.js.
const SCHEDULE_STATUSES = ["Confirmed", "TBD", "Rescheduling", "Rescheduled", "No Show", "Cancelled", "Rejected", "Interested", "Left a message"];

// How a schedule was closed, so a historical "Rejected" can be told apart
// from an automatic closure. See docs/family-reengagement-plan.md.
const COLUMNS = [
  { name: "ClosedBy", options: { type: DataTypes.ENUM("auto-completion", "staff"), allowNull: true } },
  { name: "ClosedAt", options: { type: DataTypes.DATE, allowNull: true } },
  { name: "StatusBeforeClosure", options: { type: DataTypes.ENUM(...SCHEDULE_STATUSES), allowNull: true } },
];

async function addScheduleColumn(queryInterface, { name, options }) {
  try {
    await queryInterface.addColumn("Schedule", name, options);
    console.log(`Patched Schedule table: added ${name}.`);
  } catch (error) {
    if (isDuplicateColumn(error)) return;
    throw new Error(`Could not add Schedule.${name}. Apply ${SQL_FILE} to the application database, then restart the backend. ${error.message}`);
  }
}

// Awaited by the startup gate: scheduled jobs and Schedule queries use these columns.
async function patchScheduleClosureSchema(queryInterface) {
  const columns = await queryInterface.describeTable("Schedule");
  for (const column of COLUMNS) {
    if (!hasColumn(columns, column.name)) await addScheduleColumn(queryInterface, column);
  }
}

async function patchDirectReengagementSchema(queryInterface) {
  const columns = await queryInterface.describeTable("ReengagementException");
  if (hasColumn(columns, "DirectRecruitment")) return;

  try {
    await queryInterface.addColumn("ReengagementException", "DirectRecruitment", {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
  } catch (error) {
    if (isDuplicateColumn(error)) return;
    throw new Error("Could not add ReengagementException.DirectRecruitment. Apply MySQL/migrate_direct_reengagement.sql before restarting. " + error.message);
  }
}

module.exports = { patchScheduleClosureSchema, patchDirectReengagementSchema, SCHEDULE_STATUSES };
