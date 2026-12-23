"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");

const {
  runCommand,
  minimalEnv,
  waitForHealth,
  logFailure,
  sha256Normalized,
  writeFileInPlace,
  refusal,
} = require("./common");
const { downloadAndVerify } = require("./release");

function composeArgs(projectName, projectDir) {
  return ["compose", "--project-directory", projectDir, "-p", projectName];
}

async function discoverProjectName({ run = runCommand, hostname = os.hostname() } = {}) {
  try {
    const { stdout } = await run("docker", [
      "inspect", "--format", '{{index .Config.Labels "com.docker.compose.project"}}', hostname,
    ], { env: minimalEnv() });
    const name = String(stdout || "").trim();
    if (name) return name;
  } catch { /* fall through */ }
  throw refusal("The Docker project for this installation could not be identified. Nothing was changed.");
}

function setEnvVersion(content, version) {
  const lines = content.match(/[^\r\n]*\r?\n|[^\r\n]+/g) || [];
  let found = false;
  const out = lines.map((line) => {
    const ending = line.endsWith("\r\n") ? "\r\n" : line.endsWith("\n") ? "\n" : "";
    const body = ending ? line.slice(0, -ending.length) : line;
    if (/^DRDB_VERSION=/.test(body)) {
      found = true;
      return `DRDB_VERSION=${version}${ending}`;
    }
    return line;
  });
  if (!found) {
    const newline = content.includes("\r\n") ? "\r\n" : "\n";
    if (out.length && !out[out.length - 1].endsWith("\n")) out[out.length - 1] += newline;
    out.push(`DRDB_VERSION=${version}${newline}`);
  }
  return out.join("");
}

async function getCurrentVersion({ run = runCommand, projectName, projectDir = "/project" } = {}) {
  if (!projectName) projectName = await discoverProjectName({ run });
  const { stdout } = await run("docker", [
    ...composeArgs(projectName, projectDir),
    "exec", "-T", "frontend", "wget", "-qO-",
    "http://127.0.0.1/api/systemUpdate/version",
  ], { env: minimalEnv() });
  const parsed = JSON.parse(stdout);
  if (typeof parsed.version !== "string" || !parsed.version) throw new Error("no version in health response");
  return parsed.version;
}

async function installDocker(options) {
  const {
    stateDir,
    request,
    manifest,
    fromVersion,
    report,
    run = runCommand,
    fetchImpl,
    timeoutMs,
    projectDir = "/project",
    projectName: givenProjectName,
    healthTimeoutMs,
    healthIntervalMs,
  } = options;
  const envFile = path.join(projectDir, ".env");
  const composeFile = path.join(projectDir, "docker-compose.yml");
  const backupEnv = path.join(stateDir, "previous-env");
  const backupCompose = path.join(stateDir, "previous-docker-compose.yml");

  const fail = async (message) => ({ phase: "failed", message });

  try {
    await report("preparing", "Preparing the update.");
    const projectName = givenProjectName || await discoverProjectName({ run });
    if (!fs.existsSync(envFile) || !fs.existsSync(composeFile)) {
      return fail("The Docker configuration for this installation was not found. Nothing was changed.");
    }
    const composeBefore = await fsp.readFile(composeFile);
    const composeHash = sha256Normalized(composeBefore);
    let composeDecision;
    if (composeHash === String(manifest.compose.sha256).toLowerCase()) composeDecision = "keep";
    else if (manifest.compose.previous.map((h) => String(h).toLowerCase()).includes(composeHash)) composeDecision = "replace";
    else return fail("The compose file has been customized, so the update cannot be applied automatically. Nothing was changed.");

    await fsp.mkdir(stateDir, { recursive: true, mode: 0o700 });
    await fsp.copyFile(envFile, backupEnv);
    await fsp.chmod(backupEnv, 0o600);
    await fsp.copyFile(composeFile, backupCompose);
    await fsp.chmod(backupCompose, 0o600);

    let downloadedCompose = null;
    if (composeDecision === "replace") {
      downloadedCompose = path.join(stateDir, `.download-docker-compose-${request.id}.tmp`);
      try {
        await downloadAndVerify(manifest.compose, downloadedCompose, { tag: `v${request.version}`, fetchImpl, timeoutMs });
      } catch (error) {
        await fsp.rm(downloadedCompose, { force: true }).catch(() => {});
        return fail(error.message || "The compose file could not be downloaded. Nothing was changed.");
      }
    }

    const restoreFiles = async () => {
      if (fs.existsSync(backupEnv)) await writeFileInPlace(envFile, await fsp.readFile(backupEnv));
      if (fs.existsSync(backupCompose)) await writeFileInPlace(composeFile, await fsp.readFile(backupCompose));
    };
    const restoreOrAdminFailure = async (message) => {
      try {
        await restoreFiles();
      } catch {
        return fail("The configuration files could not be restored. Please ask an administrator to check the configuration files.");
      }
      return fail(message);
    };
    const up = () => run("docker", [
      ...composeArgs(projectName, projectDir), "up", "-d", "--no-deps", "--no-build", "frontend", "backend",
    ], { env: minimalEnv() });
    const health = (expected) => {
      let consecutiveRestarting = 0;
      return waitForHealth({
        expectedVersion: expected,
        timeoutMs: healthTimeoutMs,
        intervalMs: healthIntervalMs,
        getVersion: () => getCurrentVersion({ run, projectName, projectDir }),
        crashLoopCheck: async () => {
          try {
            const { stdout } = await run("docker", [
              ...composeArgs(projectName, projectDir), "ps", "--format", "json", "frontend", "backend",
            ], { env: minimalEnv() });
            consecutiveRestarting = /restarting/i.test(stdout || "") ? consecutiveRestarting + 1 : 0;
            return consecutiveRestarting >= 3;
          } catch { consecutiveRestarting = 0; return false; }
        },
      });
    };

    // First change: .env (and compose, when replacing). Until the pull
    // succeeds, DRDB is still running, so failures here restore the files.
    try {
      await writeFileInPlace(envFile, setEnvVersion(await fsp.readFile(envFile, "utf8"), request.version));
      if (downloadedCompose) await writeFileInPlace(composeFile, await fsp.readFile(downloadedCompose));
    } catch {
      return restoreOrAdminFailure("The Docker configuration could not be updated. Nothing was changed.");
    }
    await fsp.rm(downloadedCompose, { force: true }).catch(() => {});

    try {
      await run("docker", [...composeArgs(projectName, projectDir), "config", "--quiet"], { env: minimalEnv() });
    } catch (error) {
      logFailure("Checking the new configuration failed", error);
      return restoreOrAdminFailure("The update configuration was not accepted. Nothing was changed.");
    }
    try {
      await run("docker", [...composeArgs(projectName, projectDir), "pull", "frontend", "backend"], { env: minimalEnv() });
    } catch (error) {
      logFailure("Downloading the new version failed", error);
      return restoreOrAdminFailure("The new version could not be downloaded. DRDB is still running the previous version.");
    }

    try {
      await report("restarting", "Restarting DRDB with the new version.");
      await up();
      await report("checking", "Checking that the new version is running.");
      await health(request.version);
    } catch (error) {
      logFailure(`Starting ${request.version} failed, restoring ${fromVersion}`, error);
      // Roll back: restore both files and recreate the old services.
      try {
        await report("installing", "The new version did not start correctly, so the previous version is being restored.");
        await restoreFiles();
        await up();
        await health(fromVersion);
        return {
          phase: "rolled_back",
          message: "The new version did not start correctly, so the previous version was restored. A backup was made before the update.",
        };
      } catch (rollbackError) {
        logFailure(`Restoring ${fromVersion} failed`, rollbackError);
        return fail("The new version did not start correctly and the previous version could not be confirmed. Please ask an administrator to check DRDB.");
      }
    }
    return { phase: "succeeded", message: "DRDB was updated successfully. A backup was made before the update." };
  } catch (error) {
    if (error && error.beforeChange) return fail(error.message);
    console.error("Docker update failed:", error && error.stderr ? error.stderr : (error && error.message));
    return fail("The update could not be completed. Please ask an administrator to check DRDB.");
  }
}

module.exports = {
  composeArgs,
  discoverProjectName,
  setEnvVersion,
  getCurrentVersion,
  installDocker,
};
