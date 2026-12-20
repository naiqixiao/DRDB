const { DataTypes, QueryTypes } = require("sequelize");
const { hasColumn, isDuplicateColumn } = require("./schemaColumns");

// sync creates tables but cannot express a composite association or upgrade existing columns.
async function patchScheduleEmailSchema(qi) {
  const columns = await qi.describeTable("ScheduleEmailMessage");
  for (const [name, type] of [["subject", DataTypes.TEXT], ["gmailThreadId", DataTypes.STRING(128)]]) {
    if (hasColumn(columns, name)) continue;
    try {
      await qi.addColumn("ScheduleEmailMessage", name, { type, allowNull: true });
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
