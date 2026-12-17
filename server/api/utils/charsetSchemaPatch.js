// Tables created by startup sync inherit the database default character set.
// On installs whose default is latin1, the offer and family-email tables came
// out latin1, so text such as a family's suggested time could not hold
// characters outside Western European ones. Convert them to utf8mb4 once.
//
// Runs in the background after the startup gate. It never blocks or fails
// startup: a table that cannot be converted keeps working as before, and the
// warning names the SQL to run by hand.
const TABLES = [
  "ScheduleTimeOffer",
  "ScheduleTimeOfferSlot",
  "ScheduleTimeOfferBookingCheck",
  "FamilyEmailMailbox",
  "FamilyEmailSend",
  "FamilyEmailReply",
  "FamilyEmailEvent",
];
const CHARSET = "utf8mb4";
const COLLATION = "utf8mb4_unicode_ci";

async function patchCharsetSchema(sequelize, { tables = TABLES } = {}) {
  const [rows] = await sequelize.query(
    "SELECT TABLE_NAME AS name, TABLE_COLLATION AS collation FROM information_schema.TABLES " +
      "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
  );
  const wanted = new Set(tables.map((table) => table.toLowerCase()));
  const pending = rows.filter((row) =>
    wanted.has(String(row.name).toLowerCase()) && !String(row.collation || "").startsWith(CHARSET)
  );

  const converted = [];
  for (const { name } of pending) {
    // DYNAMIC rows allow utf8mb4 index keys over 767 bytes (e.g. account VARCHAR(254)).
    const sql = `ALTER TABLE \`${name}\` ROW_FORMAT=DYNAMIC, CONVERT TO CHARACTER SET ${CHARSET} COLLATE ${COLLATION}`;
    try {
      await sequelize.query(sql);
      converted.push(name);
      console.log(`Patched ${name} table: converted to ${CHARSET}.`);
    } catch (error) {
      console.warn(`[Startup] Could not convert ${name} to ${CHARSET}; it keeps working as is. Run by hand: ${sql}; (${error.message})`);
    }
  }

  // Future tables created by sync. Needs ALTER on the database; optional.
  try {
    const [[db]] = await sequelize.query(
      "SELECT SCHEMA_NAME AS name, DEFAULT_CHARACTER_SET_NAME AS charset FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()"
    );
    if (db && db.charset !== CHARSET) {
      await sequelize.query(`ALTER DATABASE \`${db.name}\` CHARACTER SET ${CHARSET} COLLATE ${COLLATION}`);
      console.log(`Patched database ${db.name}: default character set is now ${CHARSET}.`);
    }
  } catch (error) {
    console.warn(`[Startup] Could not change the database default character set to ${CHARSET}: ${error.message}`);
  }
  return converted;
}

module.exports = { patchCharsetSchema, CHARSET_TABLES: TABLES };
