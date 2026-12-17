const { DataTypes: T } = require("sequelize");

// Keep in step with MySQL/migrate_family_email_tracking.sql.
module.exports = (db) => {
  const mailbox = {
    labId: { type: T.INTEGER, allowNull: false },
    // Empty until the lab's Gmail profile can be read, so connection failures stay visible.
    account: { type: T.STRING(254), allowNull: false },
  };
  const message = {
    ...mailbox,
    messageId: T.STRING(128),
    threadId: T.STRING(128),
  };
  const unique = (...fields) => ({ unique: true, fields });
  return {
    familyEmailSend: db.define("FamilyEmailSend", {
      ...message, recipient: T.STRING(254), familyId: T.INTEGER,
      scheduleId: T.INTEGER, appointmentIds: T.JSON, actorId: T.INTEGER,
      // The Message-ID DRDB set, and the one Gmail actually stored, which can differ.
      reference: { type: T.STRING(180), allowNull: false, unique: true },
      sentReference: T.STRING(255),
      // pending → sent | failed. "manual" means staff confirmed it in Sent mail.
      state: { type: T.STRING(16), defaultValue: "pending" },
      resolvedBy: T.INTEGER,
      initialScanAt: T.DATE,
      operationKey: { type: T.STRING(128), unique: true },
    }, { indexes: [unique("labId", "account", "messageId"), { fields: ["labId", "account", "threadId"] }, { fields: ["labId", "state"] }] }),
    familyEmailReply: db.define("FamilyEmailReply", {
      ...message, sendId: T.INTEGER, scheduleId: T.INTEGER, receivedAt: T.DATE,
      kind: T.STRING(16),
      // new | in-progress | waiting | resolved | linked (folded into parentId's item)
      status: { type: T.STRING(16), defaultValue: "new" },
      assigneeId: T.INTEGER, outcome: T.STRING(32),
      parentId: T.INTEGER,
      followUp: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
      lastReplyAt: T.DATE,
    }, { indexes: [unique("labId", "account", "messageId"), { fields: ["labId", "status"] }, { fields: ["labId", "account", "threadId"] }] }),
    familyEmailMailbox: db.define("FamilyEmailMailbox", {
      ...mailbox, historyId: T.STRING(64), lastSuccessAt: T.DATE,
      syncError: T.STRING(160), lease: T.STRING(36), leaseUntil: T.DATE,
    }, { indexes: [unique("labId", "account")] }),
    familyEmailEvent: db.define("FamilyEmailEvent", {
      replyId: { type: T.INTEGER, allowNull: false }, actorId: T.INTEGER,
      action: T.STRING(24), outcome: T.STRING(32), targetId: T.INTEGER,
    }, { indexes: [{ fields: ["replyId"] }] }),
  };
};
