#!/usr/bin/env node
// Run DRDB against a demo database.
//   npm run demo          fake Google (DRDB_DEMO)          after npm run demo:reset
//   npm run demo:google   real Google (DRDB_DEMO_GOOGLE)   after npm run demo:google:reset
// Then `npm run dev` in client/ and open http://localhost:5173.
const fs = require("fs");
const path = require("path");
const { install, readPrepared, REAL, RUNTIME } = require("./install");

const ready = REAL ? readPrepared() : fs.existsSync(path.join(RUNTIME, "api/google/labs"));
if (!ready) {
  console.error(`The demo has not been set up yet. Run \`npm run ${REAL ? "demo:google:reset -- --family-email ... --staff-email ..." : "demo:reset"}\` first.`);
  process.exit(1);
}
install();
require("../api/services/aiSettings").initialize(RUNTIME);
require("../api/services/dbSettings").disableForDemo();
if (REAL && ready.dbName !== process.env.DB_NAME) {
  console.error(`[demo] ${process.env.DB_NAME} was not prepared by demo:google:reset (it prepared ${ready.dbName}).`);
  process.exit(1);
}

async function main() {
  if (REAL) {
    const model = require("../api/models/DRDB");
    await model.schemaReady;
    const guard = require("./realGuard");
    const problems = await guard.findUnredirected(model, ready);
    if (problems.length) {
      console.error(`[demo] Refusing to start with real Google: ${problems.length} address(es) are not the ones chosen at reset:\n  ${problems.slice(0, 10).join("\n  ")}\nRun npm run demo:google:reset again, or change those addresses.`);
      process.exit(1);
    }
    guard.guardGoogleRequests(ready);
  }
  // Serve the control panel ahead of DRDB's 404 handler.
  const app = require("../app");
  app.use((req, res, next) => {
    const ip = req.socket.remoteAddress || "";
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip) ||
        !["localhost", "127.0.0.1", "[::1]"].includes(req.hostname)) return res.sendStatus(403);
    if (req.headers.origin && ![process.env.URL, `http://${req.headers.host}`].includes(req.headers.origin)) {
      return res.sendStatus(403);
    }
    next();
  });
  app.use("/demo", require(REAL ? "./realPanel" : "./panel"));
  const stack = app._router.stack;
  stack.splice(2, 0, ...stack.splice(-2));

  require("../server");
  // Texting waits for a recent synchronization; do not make the demo wait for the schedule.
  if (!REAL) require("../api/models/DRDB").schemaReady.then(() => require("../api/services/sms/reconcile").syncAll()).catch(() => {});
  if (REAL) {
    // Give Lab A's rooms calendars the connected account can write to.
    require("./roomCalendars").watchConnection(ready.labAId, path.join(RUNTIME, `api/google/labs/lab${ready.labAId}/token.json`));
  }
  console.log(`[demo] Database ${process.env.DB_NAME}; ${REAL ? "REAL Google" : "fake Google"}; reply tracking for labs ${process.env.FAMILY_EMAIL_TRACKING_LABS || "(none)"}.`);
  console.log(`[demo] Control panel: http://localhost:${process.env.PORT || 3000}/demo/   App: ${process.env.URL}`);
}

main().catch((error) => {
  console.error("[demo] Start failed:", error);
  process.exit(1);
});
