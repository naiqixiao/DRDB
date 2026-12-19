#!/usr/bin/env node
// Build the real-Google demo: database DRDB_DEMO_GOOGLE with the demo data,
// every address DRDB could email redirected to inboxes you control, and no
// Google tokens until you connect an account in Settings.
//
//   npm run demo:google:reset -- --family-email family.test@gmail.com --staff-email you@gmail.com
//
// --family-email  Every family's email. Use a second account you can sign in to,
//                 so you can answer offer forms and reply as the family.
// --staff-email   Staff addresses become plus-addresses of this one
//                 (you+priya@..., you+admin@...), which are also the logins.
//                 The domain must deliver plus-addresses (Gmail does).
process.env.DEMO_GOOGLE = "real";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { install, copyRealCredentials, PREPARED, RUNTIME, SERVER } = require("./install");

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const { isMailbox: isEmail } = require("./realGuard");

async function recreateDatabase() {
  const mysql = require(require.resolve("mysql2/promise", { paths: [SERVER] }));
  const name = process.env.DB_NAME;
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost", user: process.env.DB_USER || "drdb", password: process.env.DB_PASS || "",
  });
  await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
  await conn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.end();
  console.log(`[demo] Recreated database ${name}.`);
}

function waitForStartup() {
  return new Promise((resolve) => {
    const log = console.log;
    const timer = setTimeout(done, 30000);
    function done() { console.log = log; clearTimeout(timer); resolve(); }
    console.log = (...args) => { log(...args); if (/Seeding complete|Skipping seeder/.test(args.join(" "))) done(); };
  });
}

async function main() {
  const familyEmail = arg("family-email")?.trim().toLowerCase();
  const staffEmail = arg("staff-email")?.trim().toLowerCase();
  if (!isEmail(familyEmail) || !isEmail(staffEmail) || staffEmail.includes("+")) {
    console.error("Usage: npm run demo:google:reset -- --family-email <inbox you control> --staff-email <your address, without a +tag>");
    process.exit(1);
  }
  if (familyEmail === staffEmail) {
    console.error("Use a different inbox for the family than for staff, so replies are told apart.");
    process.exit(1);
  }

  install();
  fs.rmSync(PREPARED, { force: true });
  copyRealCredentials();
  await recreateDatabase();

  const base = spawnSync(process.execPath, [path.join(SERVER, "scripts/seed_demo.js")], {
    cwd: RUNTIME, env: process.env, stdio: "inherit",
  });
  if (base.status !== 0) throw new Error("scripts/seed_demo.js failed; see above.");

  const started = waitForStartup();
  const model = require("../api/models/DRDB");
  await model.schemaReady;
  await started;

  const { createScenarioSchedules } = require("./seedFeatures");
  const { labA, fam } = await createScenarioSchedules(model);

  // Redirect every address DRDB could email.
  await model.family.update({ Email: familyEmail }, { where: {} });
  const [local, domain] = staffEmail.split("@");
  const logins = [];
  for (const person of await model.personnel.findAll()) {
    const tag = person.Email.split("@")[0].split(".")[0].replace(/[^a-z0-9]/gi, "").toLowerCase() || `p${person.id}`;
    const address = `${local}+${tag}${person.id}@${domain}`;
    await person.update({ Email: address, Calendar: address });
    if (person.FK_Lab === labA.id && !person.Retired) logins.push(`${address.padEnd(40)} ${person.Role}`);
  }

  fs.writeFileSync(PREPARED, JSON.stringify({
    dbName: process.env.DB_NAME, familyEmail, staffEmail, trackingLabs: [labA.id], labAId: labA.id,
    preparedAt: new Date().toISOString(),
  }, null, 1));
  await model.sequelize.close();

  const s = Object.fromEntries(Object.entries(fam).map(([k, f]) => [k, f.schedule.id]));
  console.log(`
[demo] Real-Google demo ready in ${process.env.DB_NAME}. Nothing has been sent.

  1. cd server && npm run demo:google        (backend on :3000)
     cd client && npm run dev                (app on :5173)
  2. Sign in at http://localhost:5173 with password "drdb-demo" as one of these Lab A accounts:
       ${logins.join("\n       ")}
  3. Settings > connect Google for Lab A with the account that will be the lab's mailbox.
  4. Open http://localhost:3000/demo/ and point Lab A's rooms at that account's calendar.

  Every family's email is ${familyEmail}; staff mail goes to ${staffEmail} plus-addresses.
  Open schedules to offer times on (Lab A): ${[s.await, s.chose, s.other, s.expired, s.withdrawn, s.fresh].map((id) => `#${id}`).join(", ")}
  Upcoming confirmed visits to email about: ${[s.mail1, s.mail2, s.mail3, s.mail4, s.mail5, s.mail6].map((id) => `#${id}`).join(", ")}
`);
  process.exit(0);
}

main().catch((error) => {
  console.error("[demo] Reset failed:", error);
  process.exit(1);
});
