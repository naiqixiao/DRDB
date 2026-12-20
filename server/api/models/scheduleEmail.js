const { DataTypes: T } = require("sequelize");

// Keep in step with MySQL/migrate_schedule_email_conversations.sql.
// A conversation belongs to exactly one Schedule; a message belongs to one conversation.
// The service always copies FK_Schedule from the conversation row, and the SQL
// migration adds a composite foreign key so the database enforces the same rule.
module.exports = (db) => {
  const scheduleEmailThread = db.define("ScheduleEmailThread", {
    FK_Schedule: { type: T.INTEGER, allowNull: false },
    labId: { type: T.INTEGER, allowNull: false },
    // recruitment | appointment | rescheduling | completion
    purpose: { type: T.STRING(16), allowNull: false },
    bookingGeneration: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
    sequence: { type: T.INTEGER, allowNull: false, defaultValue: 1 },
    // Empty until Gmail accepts the first message.
    account: T.STRING(254),
    recipients: { type: T.STRING(512), allowNull: false, defaultValue: "" },
    subject: T.STRING(255),
    gmailThreadId: T.STRING(128),
    rootMessageId: T.STRING(128),
    rootReference: T.STRING(255),
    // Set while this is the current conversation for its context; unique, so a
    // second current conversation cannot exist. NULL once superseded.
    currentKey: { type: T.STRING(128), unique: true },
  }, { indexes: [{ fields: ["FK_Schedule", "sequence"] }] });

  const scheduleEmailMessage = db.define("ScheduleEmailMessage", {
    FK_Schedule: { type: T.INTEGER, allowNull: false },
    threadRowId: { type: T.INTEGER, allowNull: false },
    labId: { type: T.INTEGER, allowNull: false },
    account: T.STRING(254),
    emailType: { type: T.STRING(24), allowNull: false },
    direction: { type: T.STRING(4), allowNull: false, defaultValue: "out" },
    // pending | sent | failed
    state: { type: T.STRING(16), allowNull: false, defaultValue: "sent" },
    sentAt: T.DATE,
    subject: T.TEXT,
    gmailThreadId: T.STRING(128),
    messageId: T.STRING(128),
    familyEmailSendId: T.INTEGER,
    actorId: T.INTEGER,
  }, {
    indexes: [
      { unique: true, fields: ["labId", "account", "messageId"] },
      { fields: ["FK_Schedule", "sentAt"] },
    ],
  });

  scheduleEmailThread.hasMany(scheduleEmailMessage, { foreignKey: "threadRowId", as: "Messages", constraints: false });
  scheduleEmailMessage.belongsTo(scheduleEmailThread, { foreignKey: "threadRowId", as: "Thread", constraints: false });

  return { scheduleEmailThread, scheduleEmailMessage };
};
