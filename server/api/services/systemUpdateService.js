const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

const migration = require("./systemMigrationService");
const dbSettings = require("./dbSettings");

const RELEASE_URL = "https://api.github.com/repos/naiqixiao/DRDB/releases/latest";
const MANIFEST_BASE_URL = "https://github.com/naiqixiao/DRDB/releases/download";
const FETCH_TIMEOUT_MS = 10000;
const SUCCESS_CACHE_MS = 6 * 60 * 60 * 1000;
const FAILURE_CACHE_MS = 10 * 60 * 1000;
const HEARTBEAT_MAX_AGE_MS = 60 * 1000;
const REQUEST_TTL_MS = 10 * 60 * 1000;
const KEEP_PRE_UPDATE_BACKUPS = 5;
const FINAL_PHASES = ["succeeded", "rolled_back", "failed"];

const packageJson = require("../../package.json");

let cached = null; // { latest, automatic, automaticReason, checkedAt }
let lastFailure = null; // { checkError, expiresAt }
let cacheExpiresAt = 0;
let inflight = null;
let activeJob = null; // in-memory job while backing_up / queued / failed (backup stage)
let startLock = false;
let pendingStart = null;

function getCurrentVersion() {
  return packageJson.version;
}

function parseVersion(tag) {
  if (typeof tag !== "string") return null;
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function parseBareVersion(version) {
  if (typeof version !== "string") return null;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareParsed(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function compareVersions(a, b) {
  // Accepts tags (v1.2.3) or bare versions (1.2.3). Returns null if either is invalid.
  const pa = parseVersion(a) || parseBareVersion(a);
  const pb = parseVersion(b) || parseBareVersion(b);
  if (!pa || !pb) return null;
  return compareParsed(pa, pb);
}

function isCheckEnabled() {
  return String(process.env.UPDATE_CHECK_ENABLED ?? "").toLowerCase() !== "false";
}

function stateDir() {
  return process.env.UPDATE_STATE_DIR || path.resolve(__dirname, "../../update-state");
}

function conflict(message) {
  const error = new Error(message);
  error.status = 409;
  return error;
}

// The timeout covers reading the body too: the timer is cleared only
// after response.json() settles, so a stalled body aborts and rejects.
async function fetchJsonWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await globalThis.fetch(url, {
      ...options,
      headers: { "User-Agent": "DRDB", ...(options.headers || {}) },
      signal: controller.signal,
    });
    if (!response || !response.ok) {
      const error = new Error("request failed");
      error.httpStatus = response ? response.status : 0;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function shortCheckError(error) {
  if (error && error.name === "AbortError") return "Update check timed out.";
  if (error && typeof error.httpStatus === "number") {
    return `Update check failed (HTTP ${error.httpStatus}).`;
  }
  return "Could not check for updates.";
}

function readJsonFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function getUpdaterStatus() {
  const heartbeat = readJsonFile(path.join(stateDir(), "heartbeat.json"));
  if (!heartbeat || typeof heartbeat.at !== "string") return { online: false, mode: null };
  const at = Date.parse(heartbeat.at);
  if (Number.isNaN(at)) return { online: false, mode: null };
  if (Date.now() - at > HEARTBEAT_MAX_AGE_MS) return { online: false, mode: null };
  return {
    online: true,
    mode: heartbeat.mode === "docker" || heartbeat.mode === "pm2" ? heartbeat.mode : null,
  };
}

function jobFromStatusFile() {
  const data = readJsonFile(path.join(stateDir(), "status.json"));
  if (!data || typeof data.phase !== "string") return null;
  return {
    id: typeof data.id === "string" ? data.id : null,
    phase: data.phase,
    fromVersion: typeof data.fromVersion === "string" ? data.fromVersion : null,
    toVersion: typeof data.toVersion === "string" ? data.toVersion : null,
    message: typeof data.message === "string" ? data.message : null,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
  };
}

function requestFromFile() {
  const data = readJsonFile(path.join(stateDir(), "request.json"));
  if (!data || typeof data.id !== "string" || !data.id || typeof data.version !== "string" ||
      !parseBareVersion(data.version) || typeof data.requestedAt !== "string" ||
      Number.isNaN(Date.parse(data.requestedAt))) {
    return null;
  }
  return { id: data.id, version: data.version, requestedAt: data.requestedAt };
}

function jobFromRequest(request) {
  const expired = Date.now() - Date.parse(request.requestedAt) > REQUEST_TTL_MS;
  return {
    id: request.id,
    phase: expired ? "failed" : "queued",
    fromVersion: getCurrentVersion(),
    toVersion: request.version,
    message: expired
      ? "The updater did not respond to the update request."
      : "Backup complete. Waiting for the updater.",
    updatedAt: request.requestedAt,
  };
}

function getJob() {
  const fileJob = jobFromStatusFile();
  const request = requestFromFile();
  if (activeJob && (activeJob.phase === "backing_up" || activeJob.phase === "failed")) {
    return { ...activeJob };
  }
  if (activeJob && activeJob.phase === "queued") {
    // The updater has picked up our request once status.json carries our id.
    if (fileJob && fileJob.id && fileJob.id === activeJob.id) {
      activeJob = null;
      return fileJob;
    }
    if (request && request.id === activeJob.id) return jobFromRequest(request);
    // request.json is gone but status.json has not caught up yet: the
    // updater has picked it up, so this is still running -- for at most
    // REQUEST_TTL_MS from when the request was queued.
    const queuedAt = Date.parse(activeJob.updatedAt);
    if (!Number.isNaN(queuedAt) && Date.now() - queuedAt > REQUEST_TTL_MS) {
      return {
        ...activeJob,
        phase: "failed",
        message: "The updater did not respond to the update request.",
      };
    }
    return { ...activeJob };
  }
  if (fileJob && request && fileJob.id && fileJob.id === request.id) return fileJob;
  // After a backend restart activeJob is gone; derive queued/failed from
  // the persisted request.json instead of reporting no job.
  if (request) return jobFromRequest(request);
  return fileJob;
}

function isJobRunning(job) {
  return Boolean(job && !FINAL_PHASES.includes(job.phase));
}

async function evaluateManifest(tag, version) {
  // Missing/unreachable/unreadable manifest: the release is still being
  // built, so cache only briefly and re-check soon. A manifest that was
  // actually read keeps the long cache.
  const notReady = {
    automatic: false,
    automaticReason: "Update manifest is not ready yet.",
    cacheMs: FAILURE_CACHE_MS,
  };
  let manifest;
  try {
    manifest = await fetchJsonWithTimeout(
      `${MANIFEST_BASE_URL}/${encodeURIComponent(tag)}/drdb-update.json`
    );
  } catch {
    return notReady;
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return notReady;
  if (manifest.format !== 1 || manifest.version !== version) {
    return { automatic: false, automaticReason: "Update manifest does not match this release.", cacheMs: SUCCESS_CACHE_MS };
  }
  if (manifest.automatic === true) {
    return { automatic: true, automaticReason: "", cacheMs: SUCCESS_CACHE_MS };
  }
  if (typeof manifest.reason === "string" && manifest.reason.trim()) {
    return { automatic: false, automaticReason: manifest.reason.trim(), cacheMs: SUCCESS_CACHE_MS };
  }
  return { automatic: false, automaticReason: "This release requires manual installation steps.", cacheMs: SUCCESS_CACHE_MS };
}

async function doCheck() {
  try {
    const release = await fetchJsonWithTimeout(RELEASE_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
    const parsed = release && parseVersion(release.tag_name);
    if (!parsed) throw new Error("invalid release tag");
    const currentParsed = parseBareVersion(getCurrentVersion());
    const checkedAt = new Date().toISOString();
    if (!currentParsed || compareParsed(parsed, currentParsed) <= 0) {
      cached = { latest: null, automatic: false, automaticReason: "", checkedAt };
      cacheExpiresAt = Date.now() + SUCCESS_CACHE_MS;
      lastFailure = null;
      return;
    }
    const version = parsed.join(".");
    const { automatic, automaticReason, cacheMs } = await evaluateManifest(release.tag_name, version);
    cached = {
      latest: {
        version,
        notes: typeof release.body === "string" ? release.body : "",
        url: typeof release.html_url === "string" ? release.html_url : "",
        publishedAt: typeof release.published_at === "string" ? release.published_at : null,
      },
      automatic,
      automaticReason,
      checkedAt,
    };
    cacheExpiresAt = Date.now() + (cacheMs || SUCCESS_CACHE_MS);
    lastFailure = null;
  } catch (error) {
    // Never lose an earlier good result; only record a short plain message.
    lastFailure = { checkError: shortCheckError(error), expiresAt: Date.now() + FAILURE_CACHE_MS };
  }
}

function buildStatus() {
  const enabled = isCheckEnabled();
  return {
    currentVersion: getCurrentVersion(),
    checkEnabled: enabled,
    checkedAt: cached ? cached.checkedAt : null,
    checkError: enabled && lastFailure ? lastFailure.checkError : null,
    latest: cached ? cached.latest : null,
    updateAvailable: Boolean(cached && cached.latest),
    automatic: cached ? cached.automatic : false,
    automaticReason: cached ? cached.automaticReason : "",
    updater: getUpdaterStatus(),
    job: getJob(),
  };
}

async function getStatus(options = {}) {
  if (!isCheckEnabled()) return buildStatus();
  const force = Boolean(options && options.force);
  if (!force) {
    if (cached && Date.now() < cacheExpiresAt) return buildStatus();
    if (lastFailure && Date.now() < lastFailure.expiresAt) return buildStatus();
  }
  if (inflight) {
    await inflight;
    return buildStatus();
  }
  const promise = doCheck();
  inflight = promise;
  try {
    await promise;
  } finally {
    if (inflight === promise) inflight = null;
  }
  return buildStatus();
}

function checkForUpdates() {
  return getStatus({ force: true });
}

async function prunePreUpdateBackups(directory) {
  let entries;
  try {
    entries = await fsp.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  const backups = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("pre-update-")) continue;
    const full = path.join(directory, entry.name);
    let mtime = 0;
    try {
      mtime = (await fsp.stat(full)).mtimeMs;
    } catch {
      // Vanished concurrently; ignore.
    }
    backups.push({ name: entry.name, full, mtime });
  }
  backups.sort((a, b) => (b.mtime - a.mtime) || b.name.localeCompare(a.name));
  for (const backup of backups.slice(KEEP_PRE_UPDATE_BACKUPS)) {
    await fsp.rm(backup.full, { recursive: true, force: true }).catch(() => {});
  }
}

async function performUpdateStart(id, version) {
  try {
    const backupPath = await migration.createPreUpdateBackup();
    try {
      await prunePreUpdateBackups(path.dirname(backupPath));
    } catch {
      // Pruning is housekeeping; a failure must not block the update.
    }
    const directory = stateDir();
    await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
    const request = { id, version, requestedAt: new Date().toISOString() };
    const temp = path.join(directory, `.request.json.${id}.tmp`);
    await fsp.writeFile(temp, JSON.stringify(request, null, 2), { mode: 0o600 });
    await fsp.rename(temp, path.join(directory, "request.json"));
    if (activeJob && activeJob.id === id) {
      activeJob = {
        ...activeJob,
        phase: "queued",
        message: "Backup complete. Waiting for the updater.",
        updatedAt: new Date().toISOString(),
      };
    }
  } catch {
    // Deliberately generic: never surface credentials or raw command output.
    if (activeJob && activeJob.id === id) {
      activeJob = {
        ...activeJob,
        phase: "failed",
        message: "Backup failed. The update was not started.",
        updatedAt: new Date().toISOString(),
      };
    }
  }
}

async function startUpdate(version) {
  // Set the lock synchronously (before any await) so two simultaneous
  // starts yield exactly one job.
  if (startLock) throw conflict("An update is already being started.");
  startLock = true;
  try {
    if (dbSettings.isDemo()) {
      throw conflict("Updates are not available in demo mode.");
    }
    if (migration.isBusy()) {
      throw conflict("A migration is already in progress.");
    }
    const running = getJob();
    if (isJobRunning(running)) {
      throw conflict("An update is already running.");
    }
    const status = await getStatus();
    if (!status.latest || !status.updateAvailable) {
      throw conflict("No update is available.");
    }
    if (!status.updater.online) {
      throw conflict("The updater is not online.");
    }
    if (version !== status.latest.version) {
      throw conflict("The requested version is not the latest available update.");
    }
    if (!status.automatic) {
      throw conflict(
        status.automaticReason
          ? `This release does not allow automatic installation: ${status.automaticReason}`
          : "This release does not allow automatic installation."
      );
    }
    const id = crypto.randomUUID();
    activeJob = {
      id,
      phase: "backing_up",
      fromVersion: getCurrentVersion(),
      toVersion: version,
      message: "Backing up the database before updating.",
      updatedAt: new Date().toISOString(),
    };
    pendingStart = performUpdateStart(id, version);
    pendingStart = pendingStart.finally(() => {
      if (pendingStart) pendingStart = null;
    });
    return buildStatus();
  } finally {
    startLock = false;
  }
}

function resetState() {
  cached = null;
  lastFailure = null;
  cacheExpiresAt = 0;
  inflight = null;
  activeJob = null;
  startLock = false;
  pendingStart = null;
}

module.exports = {
  getCurrentVersion,
  parseVersion,
  parseBareVersion,
  compareVersions,
  isCheckEnabled,
  getStatus,
  checkForUpdates,
  startUpdate,
  prunePreUpdateBackups,
  getUpdaterStatus,
  getJob,
  resetState,
};
