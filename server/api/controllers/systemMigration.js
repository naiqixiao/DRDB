const asyncHandler = require("express-async-handler");
const { secret } = require("../services/sessionToken");
const migration = require("../services/systemMigrationService");

// A deployment grant layered on top of the live Admin role. No grants by default.
function superAdmin(req) {
  const ids = (process.env.MIGRATION_SUPER_ADMIN_IDS || "").split(",").map(id => id.trim());
  return req.userData?.role === "Admin" && ids.includes(String(req.userData.id));
}

function audit(req, outcome) {
  const event = { event: "migration.export", at: new Date().toISOString(), actor: req.userData.id, outcome };
  console.warn(JSON.stringify(event));
  return event;
}

exports.getStatus = asyncHandler(async (req, res) => {
  if (!superAdmin(req)) return res.sendStatus(403);
  res.json({ busy: migration.isBusy(), maxUploadBytes: migration.MAX_ARCHIVE_BYTES });
});

exports.exportMigration = asyncHandler(async (req, res) => {
  if (!superAdmin(req)) {
    audit(req, "denied");
    return res.sendStatus(403);
  }
  try {
    const key = secret("MIGRATION_KEY");
    if (key.equals(secret("JWT_KEY"))) throw new Error("Separate keys required");
    const url = new URL(process.env.MIGRATION_ALERT_URL);
    if (url.protocol !== "https:") throw new Error("HTTPS required");
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(audit(req, "requested")),
    });
    if (!response.ok) throw new Error("Alert rejected");
    const archive = await migration.createExport(key.toString("hex"));
    res.set("Cache-Control", "no-store");
    res.download(archive, `drdb-migration-${new Date().toISOString().slice(0, 10)}.drdb-migration`, error => {
      audit(req, error ? "interrupted" : "sent");
      migration.removeTemporaryFile(archive).catch(() => audit(req, "cleanup failed"));
      if (error && !res.headersSent) res.sendStatus(500);
      else if (error) res.destroy();
    });
  } catch {
    audit(req, "failed");
    res.status(503).json({ message: "Export unavailable. Check migration secrets, alert delivery and backup services." });
  }
});

exports.importMigration = asyncHandler(async (req, res) => {
  if (!superAdmin(req)) return res.sendStatus(403);
  const passphrase = req.headers["x-migration-passphrase"];
  if (!migration.isValidPassphrase(passphrase)) {
    return res.status(400).json({ message: "Use the migration archive passphrase." });
  }
  if (req.headers["x-migration-confirmation"] !== "REPLACE THIS SYSTEM") {
    return res.status(400).json({ message: "The destructive confirmation did not match." });
  }
  let uploadedFile;
  try {
    uploadedFile = await migration.saveUpload(req);
    res.json(await migration.importArchive(uploadedFile, passphrase));
  } catch (error) {
    console.error("Migration import failed:", error);
    if (res.destroyed) return;
    res.status(500).json({
      message: error.replacementStarted ? error.message
        : `${error.message} ${migration.needsRecovery() ? migration.maintenanceMessage() : "This system was not changed."}`,
    });
  } finally {
    if (uploadedFile) await migration.removeTemporaryFile(uploadedFile);
  }
});
