const { DataTypes: T } = require("sequelize");

// Keep in step with MySQL/migrate_whatsapp.sql.
// WhatsApp goes directly to Meta's Cloud API, never through Twilio. It has its
// own sender and template tables; SmsMessage and SmsConversation carry the
// channel, so a senderId must always be read together with that channel.
module.exports = (db) => {
  // Fresh objects each time: Sequelize writes the column name into the definition.
  const id = (more) => ({ type: T.INTEGER, allowNull: false, ...more });
  const unique = (name, ...fields) => ({ name, unique: true, fields });

  return {
    // One WhatsApp number per lab.
    whatsappSender: db.define("WhatsAppSender", {
      labId: id({ unique: true }),
      phoneNumberId: { type: T.STRING(32), allowNull: false, unique: true },
      // Comma-separated. Webhooks may still arrive for a number the lab used before.
      previousPhoneNumberIds: T.TEXT,
      wabaId: { type: T.STRING(32), allowNull: false },
      // E.164, as Meta reports it.
      phoneNumber: T.STRING(16),
      verifiedName: T.STRING(160),
      displayName: T.STRING(80),
      visitLocation: T.STRING(160),
      enabled: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
      lastWebhookAt: T.DATE,
    }),

    // The Meta-approved template chosen for one kind of booking message.
    whatsappTemplate: db.define("WhatsAppTemplate", {
      labId: id(),
      type: { type: T.STRING(24), allowNull: false },
      templateId: { type: T.STRING(32), allowNull: false },
      name: { type: T.STRING(512), allowNull: false },
      language: { type: T.STRING(16), allowNull: false },
      header: T.TEXT,
      body: T.TEXT,
      footer: T.STRING(255),
      status: { type: T.STRING(24), allowNull: false },
      category: { type: T.STRING(24), allowNull: false },
      checkedAt: T.DATE,
      editedBy: T.INTEGER,
    }, { indexes: [unique("whatsapp_template_lab_type", "labId", "type")] }),
  };
};
