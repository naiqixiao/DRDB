const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { pipeline } = require("stream/promises");
const { spawn } = require("child_process");
const config = require("../../config/general");
// Load jobs only when needed: they open the models, which patch and seed the database.
// The offline restore must not do that to a half-imported system.
const jobs = () => require("../../jobs/scheduler");

const MAGIC = Buffer.from("DRDBMIG1");
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEADER_LENGTH = MAGIC.length + SALT_LENGTH + IV_LENGTH;
const FORMAT_VERSION = 1;
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const BACKUP_DAYS = 14;
const BACKUP_NAME = /^rollback-[0-9a-f-]{36}\.drdb-migration$/;
const RUNTIME_DIRS = ["api/uploads", "data"];
let busy = false;
let maintenanceMode = false;

function isBusy() { return busy; }
function isMaintenanceMode() { return maintenanceMode || needsRecovery(); }

// This file exists from the moment an import or restore starts replacing the system
// until it finishes. It keeps DRDB paused, including after a crash or restart.
function recoveryFile() { return runtimeSource("data/migration-backups/recovery-required"); }
function needsRecovery() { return fs.existsSync(recoveryFile()); }
function recoveryBackup() { return fs.readFileSync(recoveryFile(), "utf8"); }

function maintenanceMessage() {
  return needsRecovery() && !busy
    ? "DRDB is paused because an import did not finish. Ask your administrator to follow \"Undo an import\" in the README."
    : "System migration is in progress. Please try again shortly.";
}

// Returns the backup that recovers this system. A retry must not swap the original
// backup for a snapshot of the half-imported system.
async function requireRecovery(backup) {
  if (!needsRecovery()) await fsp.writeFile(recoveryFile(), path.basename(backup), { mode: 0o600 });
  return recoveryBackup();
}

async function replaceSystem(work) {
  await restoreDatabase(path.join(work, "database.sql"));
  await replaceRuntime(work);
  await fsp.rm(recoveryFile());
}
function isValidPassphrase(value) { return typeof value === "string" && value.length >= 12 && value.length <= 1024; }

function runtimeSource(relativePath) { return path.resolve(process.cwd(), relativePath); }
function assertInside(base, target) {
  const relative = path.relative(base, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Invalid migration archive path.");
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve();
      reject(new Error(`${command} failed${stderr ? `: ${stderr.slice(0, 500)}` : ""}`));
    });
  });
}

function runOutput(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(`${command} failed: ${stderr.slice(0, 500)}`)));
  });
}

function databaseClient(dump) {
  const mysql = config.sequelize.getDialect() === "mysql";
  const command = mysql
    ? (dump ? "mysqldump" : "mysql")
    : (dump ? "mariadb-dump" : "mariadb");
  // Both client families read MYSQL_PWD. Keep credentials out of argv.
  const env = { PATH: process.env.PATH, MYSQL_PWD: process.env.DB_PASS || "" };

  // Match Sequelize's TCP connection even when the host is localhost.
  const args = ["--protocol=TCP", "-h", process.env.DB_HOST || "localhost",
    "-P", process.env.DB_PORT || "3306", "-u", process.env.DB_USER || "drdb"];
  args.push(config.DBName);
  if (dump && mysql) args.unshift("--no-tablespaces", "--set-gtid-purged=OFF");
  return { command, args, env };
}

async function dumpDatabase(destination) {
  const { command, args, env } = databaseClient(true);
  args.unshift("--single-transaction", "--routines", "--events", "--triggers", "--hex-blob", "--add-drop-table", "--default-character-set=utf8mb4");
  const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const output = fs.createWriteStream(destination, { mode: 0o600, flags: "wx" });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  await Promise.all([
    pipeline(child.stdout, output),
    new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} failed: ${stderr.slice(0, 500)}`)));
    }),
  ]);
}

async function restoreDatabase(source) {
  await new Promise((resolve, reject) => {
    const { command, args, env } = databaseClient(false);
    const child = spawn(command, args, { env, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    pipeline(fs.createReadStream(source), child.stdin).catch(reject);
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} restore failed: ${stderr.slice(0, 500)}`)));
  });
}

async function sha256(filePath) {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest("hex");
}

async function fileIndex(root) {
  const entries = [];
  async function visit(current) {
    if (!fs.existsSync(current)) return;
    const stat = await fsp.lstat(current);
    if (stat.isSymbolicLink()) throw new Error("Migration runtime directories cannot contain symbolic links.");
    if (stat.isDirectory()) {
      for (const child of await fsp.readdir(current)) await visit(path.join(current, child));
      return;
    }
    const relative = path.relative(root, current).split(path.sep).join("/");
    entries.push({ path: relative, bytes: stat.size, sha256: await sha256(current) });
  }
  await visit(root);
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

async function runtimeEntries(directory, relative) {
  const entries = await fsp.readdir(directory);
  if (relative !== "data") return entries;
  // Deployment-local files must neither travel in exports nor be removed or
  // overwritten by imports, including archives made before this exclusion.
  return entries.filter(entry => entry !== "migration-backups" &&
    entry !== "ai-settings.json" && !entry.startsWith("ai-settings.json.") &&
    entry !== "db-settings.json" && !entry.startsWith("db-settings.json."));
}

async function copyRuntimeContents(source, target, relative) {
  await fsp.mkdir(target, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(source)) return;
  if ((await fsp.lstat(source)).isSymbolicLink()) throw new Error("Invalid migration runtime directory.");
  // Copy children individually because the rollback snapshot lives inside data.
  for (const entry of await runtimeEntries(source, relative)) {
    await fsp.cp(path.join(source, entry), path.join(target, entry), { recursive: true });
  }
}

async function copyRuntime(destination) {
  for (const relative of RUNTIME_DIRS) {
    await copyRuntimeContents(runtimeSource(relative), path.join(destination, "runtime", relative), relative);
  }
}

function makeManifest(databaseHash, runtimeFiles) {
  return {
    format: "drdb-system-migration",
    formatVersion: FORMAT_VERSION,
    createdAt: new Date().toISOString(),
    database: { file: "database.sql", sha256: databaseHash },
    runtimeFiles,
    notes: "Contains participant data and password hashes. Google OAuth directories excluded.",
  };
}

async function encrypt(source, destination, passphrase) {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = await new Promise((resolve, reject) => crypto.scrypt(passphrase, salt, 32, (error, value) => error ? reject(error) : resolve(value)));
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const output = fs.createWriteStream(destination, { mode: 0o600, flags: "wx" });
  output.write(Buffer.concat([MAGIC, salt, iv]));
  await pipeline(fs.createReadStream(source), cipher, output, { end: false });
  await new Promise((resolve, reject) => output.end(cipher.getAuthTag(), (error) => error ? reject(error) : resolve()));
}

async function decrypt(source, destination, passphrase) {
  const stat = await fsp.stat(source);
  if (stat.size < HEADER_LENGTH + TAG_LENGTH || stat.size > MAX_ARCHIVE_BYTES) throw new Error("Invalid or oversized migration archive.");
  const handle = await fsp.open(source, "r");
  const header = Buffer.alloc(HEADER_LENGTH);
  const tag = Buffer.alloc(TAG_LENGTH);
  await handle.read(header, 0, HEADER_LENGTH, 0);
  await handle.read(tag, 0, TAG_LENGTH, stat.size - TAG_LENGTH);
  await handle.close();
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This is not a DRDB migration archive.");
  const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_LENGTH);
  const iv = header.subarray(MAGIC.length + SALT_LENGTH);
  const key = await new Promise((resolve, reject) => crypto.scrypt(passphrase, salt, 32, (error, value) => error ? reject(error) : resolve(value)));
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(source, { start: HEADER_LENGTH, end: stat.size - TAG_LENGTH - 1 }), decipher, fs.createWriteStream(destination, { mode: 0o600, flags: "wx" }));
  } catch (error) {
    throw new Error("Could not decrypt migration archive. Check the passphrase and file integrity.");
  }
}

async function createExport(passphrase) {
  if (busy) throw new Error("Another migration is already in progress.");
  if (needsRecovery()) throw new Error(maintenanceMessage());
  busy = true;
  maintenanceMode = true;
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), "drdb-export-"));
  try {
    await jobs().pauseJobsForMigration();
    const output = path.join(os.tmpdir(), `drdb-migration-${crypto.randomUUID()}.drdb-migration`);
    try {
      await packageSnapshot(work, output, passphrase);
    } catch (error) {
      await removeTemporaryFile(output);
      throw error;
    }
    setTimeout(() => removeTemporaryFile(output).catch(() => console.error("Expired export cleanup failed")), 3600000).unref();
    return output;
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
    maintenanceMode = false;
    busy = false;
    await jobs().resumeJobsAfterMigration().catch((error) => console.error("Could not resume jobs after export", error));
  }
}

async function saveUpload(req) {
  if (busy) throw new Error("Another migration is already in progress.");
  const length = Number(req.headers["content-length"] || 0);
  if (length && length > MAX_ARCHIVE_BYTES) throw new Error("Migration archive exceeds the 2 GiB limit.");
  const target = path.join(os.tmpdir(), `drdb-upload-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`);
  let total = 0;
  const output = fs.createWriteStream(target, { mode: 0o600 });
  req.on("data", (chunk) => {
    total += chunk.length;
    if (total > MAX_ARCHIVE_BYTES) req.destroy(new Error("Migration archive exceeds the 2 GiB limit."));
  });
  try {
    await pipeline(req, output);
  } catch (error) {
    await fsp.rm(target, { force: true });
    throw error;
  }
  return target;
}

async function validateExtracted(work) {
  const manifestPath = path.join(work, "manifest.json");
  const databasePath = path.join(work, "database.sql");
  if (!fs.existsSync(manifestPath) || !fs.existsSync(databasePath)) throw new Error("Migration archive is missing required files.");
  const manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
  if (manifest.format !== "drdb-system-migration" || manifest.formatVersion !== FORMAT_VERSION) throw new Error("Unsupported migration archive version.");
  if (manifest.database?.sha256 !== await sha256(databasePath)) throw new Error("Migration database checksum did not match.");
  const actual = await fileIndex(path.join(work, "runtime"));
  if (JSON.stringify(actual) !== JSON.stringify(manifest.runtimeFiles || [])) throw new Error("Migration runtime-file checksum did not match.");
  return manifest;
}

async function packageSnapshot(work, output, passphrase) {
  await fsp.mkdir(work, { recursive: true, mode: 0o700 });
  const databasePath = path.join(work, "database.sql");
  await dumpDatabase(databasePath);
  await copyRuntime(work);
  const manifest = makeManifest(await sha256(databasePath), await fileIndex(path.join(work, "runtime")));
  await fsp.writeFile(path.join(work, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  const tarPath = path.join(work, "migration.tar.gz");
  await run("tar", ["-czf", tarPath, "-C", work, "manifest.json", "database.sql", "runtime"]);
  await encrypt(tarPath, output, passphrase);
}

async function purgeExpiredArchives() {
  // Catch encrypted exports left behind after a worker restart.
  const temp = os.tmpdir();
  for (const entry of await fsp.readdir(temp, { withFileTypes: true })) {
    if (!entry.isFile() || !/^drdb-migration-[0-9a-f-]{36}\.drdb-migration$/.test(entry.name)) continue;
    const file = path.join(temp, entry.name);
    const stat = await fsp.lstat(file).catch(() => null);
    if (stat && (!process.getuid || stat.uid === process.getuid()) &&
        Date.now() - stat.mtimeMs >= 3600000) await removeTemporaryFile(file);
  }
  // Keep every backup until an unfinished import has been recovered.
  if (needsRecovery()) return;
  // The newest backup may be the only way back, so it never expires.
  for (const { file, createdAt } of (await listBackups()).slice(1)) {
    if (Date.now() - createdAt >= BACKUP_DAYS * 86400000) await removeTemporaryFile(file);
  }
}

// Newest first.
async function listBackups() {
  const dir = runtimeSource("data/migration-backups");
  if (!fs.existsSync(dir)) return [];
  const backups = [];
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !BACKUP_NAME.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    const stat = await fsp.stat(file);
    backups.push({ name: entry.name, file, bytes: stat.size, createdAt: stat.mtimeMs });
  }
  return backups.sort((a, b) => b.createdAt - a.createdAt);
}

async function createBackup(work, key) {
  const directory = runtimeSource("data/migration-backups");
  await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
  const backup = path.join(directory, `rollback-${crypto.randomUUID()}.drdb-migration`);
  // Only publish a complete archive. A crash can leave a .partial file, which
  // BACKUP_NAME excludes from both restore listings and retention decisions.
  const partial = backup + ".partial";
  try {
    await packageSnapshot(path.join(work, "rollback"), partial, key.toString("hex"));
    const file = await fsp.open(partial, "r+");
    try { await file.sync(); } finally { await file.close(); }
    await fsp.rename(partial, backup);
  } catch (error) {
    await removeTemporaryFile(partial);
    throw error;
  }
  return backup;
}

async function replaceRuntime(work) {
  for (const relative of RUNTIME_DIRS) {
    const target = runtimeSource(relative);
    const source = path.join(work, "runtime", relative);
    assertInside(path.resolve(process.cwd()), target);
    // Docker mounts these directories, so replace only their contents.
    await fsp.mkdir(target, { recursive: true, mode: 0o700 });
    if ((await fsp.lstat(target)).isSymbolicLink()) throw new Error("Invalid migration runtime directory.");
    for (const entry of await runtimeEntries(target, relative)) {
      await fsp.rm(path.join(target, entry), { recursive: true, force: true });
    }
    await copyRuntimeContents(source, target, relative);
  }
}

// Decrypts and verifies an archive without changing the running system.
async function unpackArchive(archive, passphrase, work) {
  const tarPath = path.join(work, "migration.tar.gz");
  await decrypt(archive, tarPath, passphrase);
  const listing = (await runOutput("tar", ["-tzf", tarPath])).split("\n").filter(Boolean);
  if (!listing.includes("manifest.json") || !listing.includes("database.sql") ||
    listing.some((entry) => entry.startsWith("/") || entry.split("/").includes("..") ||
      !(entry === "manifest.json" || entry === "database.sql" || entry === "runtime" || entry.startsWith("runtime/")))) {
    throw new Error("Migration archive has unsafe or unsupported contents.");
  }
  await run("tar", ["-xzf", tarPath, "-C", work, "--no-same-owner", "--no-same-permissions"]);
  return validateExtracted(work);
}

// Offline recovery for scripts/restore-backup.js. Nothing changes until confirm() approves.
async function restoreBackup(file, { confirm, skipBackup = false }) {
  const key = require("./sessionToken").secret("MIGRATION_KEY");
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), "drdb-restore-"));
  try {
    const manifest = await unpackArchive(file, key.toString("hex"), work);
    if (!await confirm(manifest)) return null;
    const backup = skipBackup ? null : await createBackup(work, key);
    await requireRecovery(file);
    await replaceSystem(work);
    return { createdAt: manifest.createdAt, backup };
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
  }
}

async function importArchive(archive, passphrase) {
  const { secret } = require("./sessionToken");
  const rollbackKey = secret("MIGRATION_KEY");
  if (rollbackKey.equals(secret("JWT_KEY"))) throw new Error("Separate migration key required");
  if (busy) throw new Error("Another migration is already in progress.");
  busy = true;
  maintenanceMode = true;
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), "drdb-import-"));
  try {
    await jobs().pauseJobsForMigration();
    const manifest = await unpackArchive(archive, passphrase, work);
    const backup = await createBackup(work, rollbackKey);
    const name = await requireRecovery(backup);
    try {
      await replaceSystem(work);
    } catch (cause) {
      throw Object.assign(new Error("The import failed after it started replacing this system, so data may be incomplete. " +
        `DRDB is paused and will not send reminders. Stop DRDB, then run this on the server: node scripts/restore-backup.js ${name}. ` +
        "See Full system migration in the README."), { cause, replacementStarted: true });
    }
    return { message: "Migration imported successfully.", createdAt: manifest.createdAt, preImportBackup: backup };
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
    maintenanceMode = false;
    busy = false;
    if (!needsRecovery()) {
      await jobs().resumeJobsAfterMigration().catch((error) => console.error("Could not resume jobs after import", error));
    }
  }
}

async function removeTemporaryFile(file) { await fsp.rm(file, { force: true }); }

module.exports = { needsRecovery, recoveryBackup, maintenanceMessage, purgeExpiredArchives, listBackups, restoreBackup, MAX_ARCHIVE_BYTES, createExport, importArchive, isBusy, isMaintenanceMode, isValidPassphrase, removeTemporaryFile, saveUpload };
