const { DataTypes: T } = require("sequelize");

// Keep in step with MySQL/migrate_sms.sql. See docs/twilio-sms-plan.md.
// Text history is separate from the Gmail tables, so it needs no Gmail identifiers.
// Numbers are stored as +1XXXXXXXXXX (api/services/sms/phone.js).
module.exports = (db) => {
  // Fresh objects each time: Sequelize writes the column name into the definition.
  const id = (more) => ({ type: T.INTEGER, allowNull: false, ...more });
  const phone = (more) => ({ type: T.STRING(16), allowNull: false, ...more });
  const unique = (name, ...fields) => ({ name, unique: true, fields });
  const index = (name, ...fields) => ({ name, fields });

  return {
    // One number and one Messaging Service per lab.
    smsSender: db.define("SmsSender", {
      labId: id({ unique: true }),
      phoneNumber: phone({ unique: true }),
      // Comma-separated. Parents may still text STOP to a number the lab used before.
      previousNumbers: T.TEXT,
      messagingServiceSid: T.STRING(64),
      // How texts name the lab, university included, and the approved short visit location.
      displayName: T.STRING(80),
      visitLocation: T.STRING(160),
      enabled: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
      // Outbound texting pauses when opt-outs have not been synchronized recently.
      lastSyncAt: T.DATE,
      syncCursor: T.DATE,
      syncError: T.STRING(160),
    }),

    // Append-only.
    communicationPreferenceEvent: db.define("CommunicationPreferenceEvent", {
      familyId: id(),
      // The family the change was made on, kept when that family is merged into another.
      originalFamilyId: id(),
      actorId: T.INTEGER,
      // staff | merge | phone-change
      source: { type: T.STRING(24), allowNull: false },
      previousValue: T.TEXT,
      newValue: T.TEXT,
      reason: T.STRING(255),
    }, { updatedAt: false, indexes: [index("communication_preference_family", "familyId")] }),

    // One row per suppression episode. activePhone is unique while the block
    // stands and NULL once cleared, so a number has at most one active block.
    smsOptOut: db.define("SmsOptOut", {
      phone: phone(),
      activePhone: { type: T.STRING(16), unique: true },
      labId: T.INTEGER,
      // stop-keyword | provider-21610 | staff-request
      source: { type: T.STRING(24), allowNull: false },
      providerEventId: { type: T.STRING(64), unique: true },
      blockedAt: { type: T.DATE, allowNull: false },
      blockedBy: T.INTEGER,
      clearedAt: T.DATE,
      clearedBy: T.INTEGER,
      evidence: T.TEXT,
    }, { indexes: [index("sms_opt_out_phone", "phone")] }),

    // Twilio keeps its own block per sender. This mirrors it.
    smsSenderBlock: db.define("SmsSenderBlock", {
      senderId: id(),
      phone: phone(),
      // blocked | open
      status: { type: T.STRING(16), allowNull: false },
      lastEventAt: { type: T.DATE, allowNull: false },
      resumeRequestedAt: T.DATE,
    }, { indexes: [unique("sms_sender_block_number", "senderId", "phone")] }),

    smsConversation: db.define("SmsConversation", {
      senderId: id(),
      labId: id(),
      // sms (default) or whatsapp. senderId points at SmsSender or WhatsAppSender by channel.
      channel: { type: T.STRING(12), allowNull: false, defaultValue: "sms" },
      whatsappUserId: T.STRING(191),
      lastInboundPhoneNumberId: T.STRING(32),
      phone: phone(),
      // NULL until an incoming text is matched.
      familyId: T.INTEGER,
      scheduleId: T.INTEGER,
      // new | in-progress | waiting | resolved
      status: { type: T.STRING(16), allowNull: false, defaultValue: "new" },
      assigneeId: T.INTEGER,
      outcome: T.STRING(32),
      lastInboundAt: T.DATE,
      lastOutboundAt: T.DATE,
      resolvedAt: T.DATE,
      resolvedBy: T.INTEGER,
    }, { indexes: [index("sms_conversation_number", "senderId", "phone"), index("sms_conversation_queue", "labId", "status"), index("sms_conversation_family", "familyId"), index("sms_conversation_whatsapp_user", "whatsappUserId")] }),

    smsMessage: db.define("SmsMessage", {
      senderId: id(),
      labId: id(),
      // sms (default) or whatsapp. senderId points at SmsSender or WhatsAppSender by channel.
      channel: { type: T.STRING(12), allowNull: false, defaultValue: "sms" },
      whatsappId: { type: T.STRING(191), unique: true },
      conversationId: T.INTEGER,
      familyId: T.INTEGER,
      scheduleId: T.INTEGER,
      appointmentIds: T.TEXT,
      bookingGeneration: T.INTEGER,
      // out | in
      direction: { type: T.STRING(4), allowNull: false },
      type: { type: T.STRING(24), allowNull: false },
      // NULL once removed under the retention policy.
      body: T.TEXT,
      // The original numbers, never rewritten when a family changes its number or is merged.
      fromNumber: phone(),
      toNumber: phone(),
      // out: pending | dispatching | uncertain | accepted | sent | delivered | undelivered | failed. in: received
      state: { type: T.STRING(16), allowNull: false },
      errorCode: T.STRING(16),
      segments: T.INTEGER,
      actorId: T.INTEGER,
      overrideReason: T.STRING(255),
      dispatchedAt: T.DATE,
      acceptedAt: T.DATE,
      completedAt: T.DATE,
      providerRedactedAt: T.DATE,
      twilioSid: { type: T.STRING(64), unique: true },
      reference: { type: T.STRING(64), unique: true },
      operationKey: { type: T.STRING(128), unique: true },
    }, { indexes: [index("sms_message_schedule", "scheduleId"), index("sms_message_family", "familyId"), index("sms_message_conversation", "conversationId"), index("sms_message_state", "labId", "state")] }),

    smsDeliveryEvent: db.define("SmsDeliveryEvent", {
      messageId: id(),
      status: { type: T.STRING(24), allowNull: false },
      errorCode: T.STRING(16),
      eventAt: T.DATE,
    }, { updatedAt: false, indexes: [index("sms_delivery_message", "messageId")] }),

    smsTemplate: db.define("SmsTemplate", {
      labId: id(),
      type: { type: T.STRING(24), allowNull: false },
      body: { type: T.TEXT, allowNull: false },
      version: { type: T.INTEGER, allowNull: false, defaultValue: 1 },
      editedBy: T.INTEGER,
      approvedAt: T.DATE,
    }, { indexes: [unique("sms_template_lab_type", "labId", "type")] }),

    // At most one primary reminder per booking, whichever channel sends it.
    reminderDelivery: db.define("ReminderDelivery", {
      labId: id(),
      scheduleId: id(),
      bookingGeneration: id({ defaultValue: 0 }),
      appointmentTime: { type: T.DATE, allowNull: false },
      // text | email | staff-notice
      channel: T.STRING(16),
      state: { type: T.STRING(16), allowNull: false, defaultValue: "reserved" },
      reservedAt: T.DATE,
      smsMessageId: T.INTEGER,
      emailSendId: T.INTEGER,
      fallbackChannel: T.STRING(16),
      fallbackReason: T.STRING(64),
      completedAt: T.DATE,
    }, { indexes: [unique("reminder_delivery_booking", "labId", "scheduleId", "bookingGeneration", "appointmentTime")] }),
  };
};
