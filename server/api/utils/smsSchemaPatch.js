const { DataTypes } = require("sequelize");
const { hasColumn, isDuplicateColumn } = require("./schemaColumns");

// Startup sync creates the text messaging tables; it does not add columns to
// existing tables. The defaults leave every family on email and never
// authorize a text by themselves.
const COLUMNS = [
  ["Family", "PreferredChannel", { type: DataTypes.STRING(8), allowNull: false, defaultValue: "default" }],
  ["Family", "SmsPhoneSource", { type: DataTypes.STRING(12), allowNull: false, defaultValue: "CellPhone" }],
  ["Family", "SmsDisabled", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
  ["Study", "TextSummary", { type: DataTypes.TEXT, allowNull: true }],
];

// WhatsApp shares SmsMessage and SmsConversation, told apart by channel.
const WHATSAPP_COLUMNS = [
  ["SmsMessage", "channel", { type: DataTypes.STRING(12), allowNull: false, defaultValue: "sms" }],
  ["SmsMessage", "whatsappId", { type: DataTypes.STRING(191), allowNull: true }],
  ["SmsConversation", "channel", { type: DataTypes.STRING(12), allowNull: false, defaultValue: "sms" }],
  ["SmsConversation", "whatsappUserId", { type: DataTypes.STRING(191), allowNull: true }],
];

async function addColumns(queryInterface, columns, migration) {
  const tables = {};
  for (const [table, name, options] of columns) {
    tables[table] ||= await queryInterface.describeTable(table);
    if (hasColumn(tables[table], name)) continue;
    try {
      await queryInterface.addColumn(table, name, options);
      console.log(`Patched ${table} table: added ${name}.`);
    } catch (error) {
      if (isDuplicateColumn(error)) continue;
      throw new Error(`Could not add ${table}.${name}. Apply ${migration}, then restart the backend. ${error.message}`);
    }
  }
}

async function ensureIndex(queryInterface, table, fields, name, unique) {
  const indexes = await queryInterface.showIndex(table);
  const present = indexes.some(index =>
    Boolean(index.unique) === unique && index.fields.map(field => field.attribute).join(",") === fields.join(","));
  if (present) return;
  try {
    await queryInterface.addIndex(table, fields, { name, unique });
  } catch (error) {
    // Another worker added it between the check and the add.
    if ([error, error.original, error.parent].some(cause => cause && (Number(cause.errno) === 1061 || cause.code === "ER_DUP_KEYNAME"))) return;
    throw error;
  }
}

// The mysql dialect returns table names as strings; the mariadb dialect returns
// { tableName, schema } for every database the user can see. Names may also
// differ in case (lower_case_table_names=1 on Linux).
function tableNames(tables, database) {
  const db = database && String(database).toLowerCase();
  return new Set(tables
    .filter((t) => !db || typeof t !== "object" || !t.schema || String(t.schema).toLowerCase() === db)
    .map((t) => String(t?.tableName ?? t).toLowerCase()));
}

/**
 * Install the WhatsApp prerequisites before sequelize.sync(): sync() adds
 * missing indexes to existing tables, so the sms_conversation_whatsapp_user
 * index would be created before SmsConversation.whatsappUserId exists.
 * Only tables that already exist get columns here; fresh installs are
 * created from the models by sync(). Indexes stay ensured after sync().
 */
async function patchWhatsAppColumnsBeforeSync(queryInterface) {
  const tables = tableNames(await queryInterface.showAllTables(), queryInterface.sequelize?.config?.database);
  const exists = table => tables.has(table.toLowerCase());
  for (const [table, name, options] of WHATSAPP_COLUMNS) {
    if (!exists(table)) continue;
    if (hasColumn(await queryInterface.describeTable(table), name)) continue;
    try {
      await queryInterface.addColumn(table, name, options);
      console.log(`Patched ${table} table: added ${name}.`);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }
}

async function patchSmsSchema(queryInterface) {
  await addColumns(queryInterface, COLUMNS, "MySQL/migrate_sms.sql");
  // Earlier installations assigned email to every family. Preserve recorded
  // choices (including merges) and leave their contact history untouched.
  const family = await queryInterface.describeTable("Family");
  if (String(family.PreferredChannel?.defaultValue).replace(/'/g, "") === "email") {
    await queryInterface.sequelize.query(`UPDATE Family f SET PreferredChannel = 'default'
      WHERE f.PreferredChannel = 'email' AND NOT EXISTS (
        SELECT 1 FROM CommunicationPreferenceEvent e
        WHERE e.familyId = f.id AND e.newValue LIKE '%"PreferredChannel"%'
      )`);
    await queryInterface.sequelize.query("ALTER TABLE Family ALTER COLUMN PreferredChannel SET DEFAULT 'default'");
  }
  await addColumns(queryInterface, [
    ...WHATSAPP_COLUMNS,
    ["SmsConversation", "lastInboundPhoneNumberId", { type: DataTypes.STRING(32), allowNull: true }],
    ["WhatsAppTemplate", "header", { type: DataTypes.TEXT, allowNull: true }],
  ], "MySQL/migrate_whatsapp.sql");
  // Startup sync creates new tables but does not add these keys to existing ones.
  await ensureIndex(queryInterface, "SmsMessage", ["whatsappId"], "whatsappId", true);
  await ensureIndex(queryInterface, "SmsConversation", ["whatsappUserId"], "sms_conversation_whatsapp_user", false);
}

module.exports = { patchSmsSchema, patchWhatsAppColumnsBeforeSync };
