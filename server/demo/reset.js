#!/usr/bin/env node
// Rebuild the demo from scratch: drop and recreate the demo database, fill it
// with scripts/seed_demo.js, then add the time-offer and email-tracking
// scenarios through DRDB's own services against the fake Google.
//
// Only ever touches a database with a dedicated demo name (DRDB_DEMO unless
// DEMO_DB_NAME says otherwise).
// Never inherit a real-Google shell setting for the fake reset command.
process.env.DEMO_GOOGLE = "fake";
const path = require("path");
const { spawnSync } = require("child_process");
const { install, writeCredentials, RUNTIME, SERVER } = require("./install");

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
  // Loading the models runs DRDB's startup tasks in the background; wait for them.
  return new Promise((resolve) => {
    const log = console.log;
    const timer = setTimeout(done, 30000);
    function done() { console.log = log; clearTimeout(timer); resolve(); }
    console.log = (...args) => { log(...args); if (/Seeding complete|Skipping seeder/.test(args.join(" "))) done(); };
  });
}

async function main() {
  install();
  require("./fakeGoogle").reset();
  await recreateDatabase();

  const base = spawnSync(process.execPath, [path.join(SERVER, "scripts/seed_demo.js")], {
    cwd: RUNTIME, env: process.env, stdio: "inherit",
  });
  if (base.status !== 0) throw new Error("scripts/seed_demo.js failed; see above.");

  const started = waitForStartup();
  const model = require("../api/models/DRDB");
  await model.schemaReady;
  await started;
  const labs = await model.lab.findAll({ attributes: ["id", "Email"] });
  writeCredentials(labs);
  process.env.FAMILY_EMAIL_TRACKING_LABS = labs.map((l) => l.id).join(",");

  const { seedFeatures } = require("./seedFeatures");
  const summary = await seedFeatures(model);
  const { seedTexts } = require("./seedTexts");
  await seedTexts(model);
  await model.sequelize.close();

  const s = summary.scheduleIds;
  console.log(`
[demo] Ready. Start it with  npm run demo  (in server/) and  npm run dev  (in client/).
       App:           http://localhost:5173   demo.admin@example.org / drdb-demo
       Control panel: http://localhost:3000/demo/

  Time offers (Lab A, Appointments page):
    #${s.await}  ${summary.families.await}: offer sent, waiting for the family (answer it in the panel)
    #${s.chose}  ${summary.families.chose}: family chose a time; staff notified
    #${s.other}  ${summary.families.other}: family asked for a different time
    #${s.expired}  ${summary.families.expired}: offer expired unanswered
    #${s.withdrawn}  ${summary.families.withdrawn}: offer withdrawn
    #${s.fresh}  ${summary.families.fresh}: no offer yet; a room-calendar block makes one slot conflict

  Family email replies (Lab A):
    new, in progress, waiting, resolved, a follow-up thread, a bounce,
    an auto-reply, a reply from an unknown address, and an unconfirmed send.
`);
  process.exit(0);
}

main().catch((error) => {
  console.error("[demo] Reset failed:", error);
  process.exit(1);
});
