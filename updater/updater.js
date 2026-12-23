"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

const {
  readJsonFile,
  writeStatus,
  writeHeartbeat,
  isValidRequest,
  isExpiredRequest,
  isFinalPhase,
  runCommand,
  refusal,
} = require("./common");
const { getValidatedRelease } = require("./release");
const docker = require("./docker");
const pm2 = require("./pm2");

function defaultStateDir() {
  return process.env.UPDATE_STATE_DIR || path.resolve(__dirname, "..", "server", "update-state");
}

function parseMode(env = process.env) {
  if (env.UPDATER_MODE === "docker" || env.UPDATER_MODE === "pm2") return env.UPDATER_MODE;
  throw refusal("UPDATER_MODE must be docker or pm2.");
}

async function startupInterruptedCheck(stateDir) {
  const status = readJsonFile(path.join(stateDir, "status.json"));
  if (status && typeof status.phase === "string" && !isFinalPhase(status.phase)) {
    return writeStatus(stateDir, {
      id: typeof status.id === "string" ? status.id : null,
      phase: "failed",
      fromVersion: typeof status.fromVersion === "string" ? status.fromVersion : null,
      toVersion: typeof status.toVersion === "string" ? status.toVersion : null,
      message: "The update was interrupted. Please ask an administrator to check DRDB.",
    });
  }
  return null;
}

async function handleRequest(request, options = {}) {
  const {
    mode,
    stateDir,
    run = runCommand,
    fetchImpl,
    timeoutMs,
    healthTimeoutMs,
    healthIntervalMs,
    gitUrl,
    projectDir = "/project",
    settings: givenSettings,
  } = options;
  const report = (phase, message) => writeStatus(stateDir, {
    id: request.id, phase, fromVersion: null, toVersion: request.version, message,
  });
  // Keep a fromVersion once known by re-reporting through a closure variable.
  let fromVersion = null;
  const reportWithFrom = (phase, message) => writeStatus(stateDir, {
    id: request.id, phase, fromVersion, toVersion: request.version, message,
  });

  try {
    await fsp.rm(path.join(stateDir, "request.json"), { force: true });
  } catch { /* already gone */ }

  try {
    await report("preparing", "Preparing the update.");
    try {
      if (mode === "docker") {
        const projectName = await docker.discoverProjectName({ run });
        fromVersion = await docker.getCurrentVersion({ run, projectName, projectDir });
      } else if (mode === "pm2") {
        const settings = givenSettings || pm2.loadPm2Settings(process.env);
        fromVersion = await pm2.getCurrentVersion({ healthUrl: settings.healthUrl, fetchImpl });
      } else {
        throw refusal("UPDATER_MODE must be docker or pm2.");
      }
    } catch (error) {
      if (error && error.beforeChange) throw error;
      return writeStatus(stateDir, {
        id: request.id, phase: "failed", fromVersion: null, toVersion: request.version,
        message: "DRDB is not answering normally, so the update was not started. Nothing was changed.",
      });
    }

    const validated = await getValidatedRelease({
      request,
      currentVersion: fromVersion,
      requireClient: mode === "pm2",
      requireCompose: mode === "docker",
      fetchImpl,
      timeoutMs,
    });

    let result;
    if (mode === "docker") {
      result = await docker.installDocker({
        stateDir, request, manifest: validated.manifest, fromVersion,
        report: reportWithFrom, run, fetchImpl, timeoutMs, projectDir,
        healthTimeoutMs, healthIntervalMs,
      });
    } else {
      const settings = givenSettings || pm2.loadPm2Settings(process.env);
      result = await pm2.installPm2({
        stateDir, request, manifest: validated.manifest, fromVersion,
        report: reportWithFrom, run, fetchImpl, timeoutMs, settings, gitUrl,
        healthTimeoutMs, healthIntervalMs,
      });
    }
    const status = await writeStatus(stateDir, {
      id: request.id, phase: result.phase, fromVersion, toVersion: request.version,
      message: result.message,
    });
    return { ...status, restart: Boolean(result.restart) };
  } catch (error) {
    if (error && error.beforeChange) {
      return writeStatus(stateDir, {
        id: request.id, phase: "failed", fromVersion, toVersion: request.version, message: error.message,
      });
    }
    console.error("Update failed:", error && error.stderr ? error.stderr : (error && error.message));
    return writeStatus(stateDir, {
      id: request.id, phase: "failed", fromVersion, toVersion: request.version,
      message: "The update could not be completed. Please ask an administrator to check DRDB.",
    });
  }
}

async function pollOnce(options = {}) {
  const { stateDir, mode, busy = false, ...rest } = options;
  if (busy) return null;
  const file = path.join(stateDir, "request.json");
  if (!fs.existsSync(file)) return null;
  const request = readJsonFile(file);
  if (!isValidRequest(request) || isExpiredRequest(request)) {
    await fsp.rm(file, { force: true }).catch(() => {});
    if (request && typeof request.id === "string" && request.id) {
      await writeStatus(stateDir, {
        id: request.id, phase: "failed", fromVersion: null,
        toVersion: typeof request.version === "string" ? request.version : null,
        message: "This update request had expired before it could be installed. Nothing was changed.",
      });
    }
    return null;
  }
  return handleRequest(request, { stateDir, mode, ...rest });
}

async function main() {
  let mode;
  try {
    mode = parseMode();
    if (mode === "pm2") pm2.loadPm2Settings(process.env);
  } catch (error) {
    console.error(error.message || "The updater could not start.");
    process.exit(1);
  }
  const stateDir = defaultStateDir();
  await fsp.mkdir(stateDir, { recursive: true, mode: 0o700 });
  await writeHeartbeat(stateDir, mode);
  setInterval(() => { writeHeartbeat(stateDir, mode).catch(() => {}); }, 10000).unref();
  await startupInterruptedCheck(stateDir).catch(() => {});
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    pollOnce({ stateDir, mode })
      .then((result) => {
        if (result && result.restart && result.phase === "succeeded") process.exit(0);
      })
      .catch((error) => console.error("Update polling failed:", error && error.message))
      .finally(() => { busy = false; });
  }, 5000);
}

if (require.main === module) main();

module.exports = {
  defaultStateDir,
  parseMode,
  startupInterruptedCheck,
  handleRequest,
  pollOnce,
  main,
};
