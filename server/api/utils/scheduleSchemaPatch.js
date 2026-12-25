const { hasColumn, isDuplicateColumn } = require("./schemaColumns");
const { DataTypes } = require("sequelize");

// Keep in step with Schedule.Status in SequelizeAuto/Schedule.js.
const SCHEDULE_STATUSES = ["Confirmed", "TBD", "Rescheduling", "Rescheduled", "No Show", "Cancelled", "Rejected", "Interested", "Left a message"];

// How a schedule was closed, so a historical "Rejected" can be told apart
// from an automatic closure (docs/family-reengagement-plan.md), plus the
// deferred-availability columns.
const COLUMNS = [
  { name: "ClosedBy", options: { type: DataTypes.ENUM("auto-completion", "staff"), allowNull: true }, sqlFile: "MySQL/migrate_schedule_closure.sql" },
  { name: "ClosedAt", options: { type: DataTypes.DATE, allowNull: true }, sqlFile: "MySQL/migrate_schedule_closure.sql" },
  { name: "StatusBeforeClosure", options: { type: DataTypes.ENUM(...SCHEDULE_STATUSES), allowNull: true }, sqlFile: "MySQL/migrate_schedule_closure.sql" },
  { name: "DeferredUntil", options: { type: DataTypes.DATEONLY, allowNull: true }, sqlFile: "MySQL/migrate_schedule_deferred.sql" },
  { name: "DeferredNote", options: { type: DataTypes.TEXT, allowNull: true }, sqlFile: "MySQL/migrate_schedule_deferred.sql" },
  { name: "FollowUpAttemptedAt", options: { type: DataTypes.DATE, allowNull: true }, sqlFile: "MySQL/migrate_schedule_deferred.sql" },
  { name: "FollowUpAttemptedBy", options: { type: DataTypes.INTEGER, allowNull: true }, sqlFile: "MySQL/migrate_schedule_deferred.sql" },
  { name: "AvailabilityPromptedAt", options: { type: DataTypes.DATE, allowNull: true }, sqlFile: "MySQL/migrate_schedule_deferred.sql" },
  { name: "BookingGeneration", options: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, sqlFile: "MySQL/migrate_schedule_email_conversations.sql" },
  { name: "SnapshotStudyId", options: { type: DataTypes.INTEGER, allowNull: true }, sqlFile: "MySQL/migrate_schedule_snapshot.sql" },
  { name: "SnapshotChildId", options: { type: DataTypes.INTEGER, allowNull: true }, sqlFile: "MySQL/migrate_schedule_snapshot.sql" },
];

async function addScheduleColumn(queryInterface, { name, options, sqlFile }) {
  try {
    await queryInterface.addColumn("Schedule", name, options);
    console.log(`Patched Schedule table: added ${name}.`);
  } catch (error) {
    if (isDuplicateColumn(error)) return;
    throw new Error(`Could not add Schedule.${name}. Apply ${sqlFile} to the application database, then restart the backend. ${error.message}`);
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
