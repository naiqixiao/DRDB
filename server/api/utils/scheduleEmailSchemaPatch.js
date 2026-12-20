const { DataTypes, QueryTypes } = require("sequelize");
const { hasColumn, isDuplicateColumn } = require("./schemaColumns");

// sync creates tables but cannot express a composite association or upgrade existing columns.
async function patchScheduleEmailSchema(qi) {
  const columns = await qi.describeTable("ScheduleEmailMessage");
  for (const [name, type] of [["operationKey", DataTypes.STRING(128)], ["reference", DataTypes.STRING(255)], ["subject", DataTypes.TEXT], ["gmailThreadId", DataTypes.STRING(128)]]) {
    if (hasColumn(columns, name)) continue;
    try {
      await qi.addColumn("ScheduleEmailMessage", name, { type, allowNull: true });
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }

  const messageIndexes = await qi.showIndex("ScheduleEmailMessage");
  if (!messageIndexes.some(index => index.unique && index.fields.length === 1 && index.fields[0].attribute === "operationKey")) {
    await qi.addIndex("ScheduleEmailMessage", ["operationKey"], { name: "schedule_email_operation", unique: true });
  }

  const threadColumns = await qi.describeTable("ScheduleEmailThread");
  for (const [name, options] of [
    ["state", { type: DataTypes.STRING(16), allowNull: false, defaultValue: "open" }],
    ["pendingKey", { type: DataTypes.STRING(128), allowNull: true }],
    ["pendingReference", { type: DataTypes.STRING(255), allowNull: true }],
    ["leaseUntil", { type: DataTypes.DATE, allowNull: true }],
    ["flag", { type: DataTypes.STRING(24), allowNull: true }],
  ]) {
    if (hasColumn(threadColumns, name)) continue;
    try {
      await qi.addColumn("ScheduleEmailThread", name, options);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }

  const indexes = await qi.showIndex("ScheduleEmailThread");
  if (!indexes.some(index => index.unique && index.fields.map(field => field.attribute).join(",") === "id,FK_Schedule")) {
    await qi.addIndex("ScheduleEmailThread", ["id", "FK_Schedule"], {
      name: "schedule_email_thread_id_schedule", unique: true,
    });
  }
  if (!indexes.some(index => index.unique && index.fields.map(field => field.attribute).join(",") === "pendingKey")) {
    await qi.addIndex("ScheduleEmailThread", ["pendingKey"], { name: "schedule_email_thread_pending_key", unique: true });
  }

  const constraints = await qi.sequelize.query(
    "SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS constraintName FROM information_schema.REFERENTIAL_CONSTRAINTS " +
    "WHERE CONSTRAINT_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN ('scheduleemailthread', 'scheduleemailmessage')",
    { type: QueryTypes.SELECT }
  );
  for (const [table, name, definition] of [
    ["ScheduleEmailThread", "schedule_email_thread_schedule_fk", "FOREIGN KEY (FK_Schedule) REFERENCES Schedule (id)"],
    ["ScheduleEmailMessage", "schedule_email_message_thread_fk",
      "FOREIGN KEY (threadRowId, FK_Schedule) REFERENCES ScheduleEmailThread (id, FK_Schedule)"],
  ]) {
    if (constraints.some(row => row.tableName.toLowerCase() === table.toLowerCase() && row.constraintName === name)) continue;
    await qi.sequelize.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` ${definition} ON DELETE CASCADE`);
  }
}

module.exports = { patchScheduleEmailSchema };
