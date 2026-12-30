require("dotenv").config({ path: require("path").join(__dirname, ".env") });
require("./api/services/sessionToken").secret("JWT_KEY");
require("./api/services/aiSettings").initialize();
// Must run before ./app (and therefore config/general.js) so saved database
// overrides land in process.env before Sequelize is created.
// The demo has its own database and turns these overrides off.
const dbSettings = require("./api/services/dbSettings");
if (!dbSettings.isDemo()) dbSettings.initialize();
const http = require("http");
const migration = require("./api/services/systemMigrationService");
// After an unfinished import, do not load the app: opening the models patches and
// seeds the database. Only explain the pause until a backup is restored.
const paused = migration.needsRecovery();
const app = paused ? explainPause : require("./app");

const port = process.env.PORT || process.env.port || 3000;

const server = http.createServer(app);

process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);

let connections = [];

server.on('connection', connection => {
  connections.push(connection);
  connection.on('close', () => connections = connections.filter(curr => curr !== connection));
});

function explainPause(req, res) {
  const message = migration.maintenanceMessage();
  res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ message, error: message }));
}

if (paused) {
  console.error("[Startup] An import did not finish, so DRDB is paused and no jobs will run. " +
    "Run node scripts/restore-backup.js to see how to recover.");
  server.listen(port);
} else require("./api/models/DRDB").schemaReady
  // Do not accept traffic or start scheduled jobs until required migrations pass.
  .then(() => {
    const purge = () => migration.purgeExpiredArchives()
      .catch(() => console.error("Migration archive expiry failed"));
    purge();
    setInterval(purge, 3600000).unref();
    server.listen(port, function () {
      console.log("Listening to port " + port);
    });
    const { registerJobs, runStartupCatchUp } = require("./jobs/scheduler");
    registerJobs()
      .then(() =>
        // P1 self-heal: run once if the last successful sweep is stale
        // (e.g. the server was down across the nightly 0:15 run).
        runStartupCatchUp()
      )
      .catch((error) => {
        console.error("[Jobs] Failed to register scheduled tasks:", error);
      });
  })
  .catch((error) => {
    console.error("[Startup] Database initialization failed; backend was not started:", error);
    process.exit(1);
  });

function shutDown() {
  console.log('Received kill signal, shutting down gracefully');
  server.close(() => {
    console.log('Closed out remaining connections');
    process.exit(0);
  });

  setTimeout(() => {
    console.error('Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 10000);

  connections.forEach(curr => curr.end());
  setTimeout(() => connections.forEach(curr => curr.destroy()), 5000);
}
