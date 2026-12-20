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
    // pending until first acceptance, then anchor-pending or open. pendingKey serializes
    // delivery for this context, including continuations on an open conversation.
    state: { type: T.STRING(16), allowNull: false, defaultValue: "open" },
    pendingKey: { type: T.STRING(128), unique: true },
    // The Message-ID reserved for the first message, so Gmail's Sent mail can confirm a send we never saw accepted.
    pendingReference: T.STRING(255),
    leaseUntil: T.DATE,
    // thread-mismatch: Gmail placed a continuation in another thread. Staff review; histories are never merged.
    flag: T.STRING(24),
  }, { indexes: [{ fields: ["FK_Schedule", "sequence"] }] });

  const scheduleEmailMessage = db.define("ScheduleEmailMessage", {
    FK_Schedule: { type: T.INTEGER, allowNull: false },
    threadRowId: { type: T.INTEGER, allowNull: false },
    labId: { type: T.INTEGER, allowNull: false },
    account: T.STRING(254),
    emailType: { type: T.STRING(24), allowNull: false },
    direction: { type: T.STRING(4), allowNull: false, defaultValue: "out" },
    // Stable retry identity and reserved RFC Message-ID survive ambiguous Gmail results.
    operationKey: { type: T.STRING(128), unique: true },
    reference: T.STRING(255),
    // pending | uncertain | sent | failed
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
