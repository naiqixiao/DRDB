"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");

const {
  runCommand,
  fetchJsonWithTimeout,
  waitForHealth,
  logFailure,
  satisfiesNodeRange,
  refusal,
} = require("./common");
const { GIT_URL, downloadAndVerify } = require("./release");

function loadPm2Settings(env = process.env, defaultRoot) {
  const root = env.DRDB_ROOT || defaultRoot || path.resolve(__dirname, "..");
  const name = env.DRDB_PM2_NAME || "";
  const webRoot = env.DRDB_WEB_ROOT || "";
  const healthUrl = env.DRDB_HEALTH_URL || "http://127.0.0.1:3000/api/systemUpdate/version";
  if (!root || !fs.existsSync(root)) throw refusal("DRDB_ROOT is not set to an existing folder.");
  if (!name) throw refusal("DRDB_PM2_NAME is not set.");
  if (!webRoot) throw refusal("DRDB_WEB_ROOT is not set.");
  if (!fs.existsSync(path.join(webRoot, "index.html"))) {
    throw refusal("DRDB_WEB_ROOT does not contain index.html.");
  }
  try {
    const parsed = new URL(healthUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad protocol");
  } catch {
    throw refusal("DRDB_HEALTH_URL is not a valid URL.");
  }
  return { root, name, webRoot, healthUrl };
}

async function getCurrentVersion({ healthUrl, fetchImpl, timeoutMs = 5000 } = {}) {
  const parsed = await fetchJsonWithTimeout(healthUrl, { fetchImpl, timeoutMs });
  if (!parsed || typeof parsed.version !== "string" || !parsed.version) throw new Error("no version in health response");
  return parsed.version;
}

// Names come from 'tar -tzf' (one per line, layout-independent). The
// verbose '-tv' listing is used only for its first character (entry type),
// whose column count differs between GNU and BSD tar.
function parseTarNames(stdout) {
  return String(stdout || "").split("\n").map((line) => line.trim()).filter(Boolean);
}

function parseTarTypes(stdout) {
  return String(stdout || "").split("\n").map((line) => line[0]).filter(Boolean);
}

function isUnsafeTarName(name) {
  return typeof name !== "string" || !name || name.startsWith("/") ||
    name.split("/").includes("..");
}

function checkTarEntries(names, types) {
  if (types.some((type) => type === "l" || type === "h")) {
    throw refusal("The client files contain a link, so the update cannot be applied automatically. Nothing was changed.");
  }
  if (names.some(isUnsafeTarName)) {
    throw refusal("The client files contain an unsafe path, so the update cannot be applied automatically. Nothing was changed.");
  }
}

async function assertTarSafe(archive, run) {
  let namesListing;
  let typesListing;
  try {
    namesListing = await run("tar", ["-tzf", archive]);
    typesListing = await run("tar", ["-tvzf", archive]);
  } catch {
    throw refusal("The client files could not be read. Nothing was changed.");
  }
  checkTarEntries(parseTarNames(namesListing.stdout), parseTarTypes(typesListing.stdout));
  return namesListing.stdout;
}

async function assertNoSymlinks(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw refusal("The client files contain a link, so the update cannot be applied automatically. Nothing was changed.");
    if (entry.isDirectory()) await assertNoSymlinks(full);
  }
}

async function copyExceptIndex(source, destination) {
  await fsp.mkdir(destination, { recursive: true });
  for (const entry of await fsp.readdir(source, { withFileTypes: true })) {
    if (entry.name === "index.html") continue;
    await fsp.cp(path.join(source, entry.name), path.join(destination, entry.name), { recursive: true });
  }
}

async function restoreWebsite(backup, destination) {
  // Copy the saved files over the web root, index.html last. Never delete
  // anything in the web root, so an interruption still serves a website.
  await copyExceptIndex(backup, destination);
  await fsp.cp(path.join(backup, "index.html"), path.join(destination, "index.html"));
}

async function installPm2(options) {
  const {
    stateDir,
    request,
    manifest,
    fromVersion,
    report,
    run = runCommand,
    fetchImpl,
    timeoutMs,
    settings,
    gitUrl = GIT_URL,
    healthTimeoutMs,
    healthIntervalMs,
  } = options;
  const fail = (message) => ({ phase: "failed", message });
  const git = (...args) => run("git", ["-C", settings.root, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  let unstableBaseline = 0;
  const readUnstableRestarts = async () => {
    try {
      const { stdout } = await run("pm2", ["jlist"]);
      const list = JSON.parse(stdout || "[]");
      const entry = Array.isArray(list) ? list.find((e) => e && e.name === settings.name) : null;
      if (!entry || !entry.pm2_env) return { unstable: 0, status: null };
      return {
        unstable: Number(entry.pm2_env.unstable_restarts) || 0,
        status: entry.pm2_env.status || null,
      };
    } catch { return { unstable: 0, status: null }; }
  };
  const health = (expected) => waitForHealth({
    expectedVersion: expected,
    timeoutMs: healthTimeoutMs,
    intervalMs: healthIntervalMs,
    getVersion: () => getCurrentVersion({ healthUrl: settings.healthUrl, fetchImpl, timeoutMs: 5000 }),
    crashLoopCheck: async () => {
      const { unstable, status } = await readUnstableRestarts();
      return status === "errored" || unstable >= unstableBaseline + 3;
    },
  });

  let workDir = null;
  let originalCommit = null;
  let changed = false;
  let nodeModulesMoved = false;
  let websiteTouched = false;

  const rollback = async () => {
    let ok = true;
    try {
      if (originalCommit) await git("reset", "--keep", originalCommit);
    } catch { ok = false; }
    if (nodeModulesMoved) {
      try {
        const current = path.join(settings.root, "server", "node_modules");
        const previous = path.join(settings.root, "server", ".node_modules.previous");
        if (fs.existsSync(previous)) {
          if (fs.existsSync(current)) await fsp.rm(current, { recursive: true, force: true });
          await fsp.rename(previous, current);
        }
      } catch { ok = false; }
    }
    if (websiteTouched) {
      try {
        const backup = path.join(stateDir, "previous-website");
        if (fs.existsSync(backup)) await restoreWebsite(backup, settings.webRoot);
      } catch { ok = false; }
    }
    // Crashes of the new version must not count against the restored one.
    unstableBaseline = (await readUnstableRestarts()).unstable;
    try { await run("pm2", ["reload", settings.name]); } catch { ok = false; }
    try { await health(fromVersion); } catch (error) { ok = false; logFailure(`Restoring ${fromVersion} failed`, error); }
    if (ok) {
      return {
        phase: "rolled_back",
        message: "The new version did not start correctly, so the previous version was restored. A backup was made before the update.",
      };
    }
    return fail("The new version did not start correctly and the previous version could not be confirmed. Please ask an administrator to check DRDB.");
  };

  try {
    // ---- Pre-change preparation: nothing is modified yet. ----
    await report("preparing", "Preparing the update.");
    workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "drdb-updater-"));
    const archive = path.join(workDir, manifest.clientArchive.name);
    await downloadAndVerify(manifest.clientArchive, archive, { tag: `v${request.version}`, fetchImpl, timeoutMs });
    const extractDir = path.join(workDir, "extract");
    await fsp.mkdir(extractDir, { recursive: true });
    await assertTarSafe(archive, run);
    await run("tar", ["-xzf", archive, "-C", extractDir]);
    await assertNoSymlinks(extractDir);
    if (!fs.existsSync(path.join(extractDir, "index.html"))) {
      return fail("The client files do not contain a website, so the update cannot be applied automatically. Nothing was changed.");
    }
    let statusOut;
    try {
      statusOut = await git("status", "--porcelain", "--untracked-files=no");
    } catch {
      return fail("The server folder could not be checked, so the update cannot be applied automatically. Nothing was changed.");
    }
    if (statusOut.stdout.trim()) {
      return fail("This server has local code changes, so the update cannot be applied automatically. Nothing was changed.");
    }
    try {
      await git("fetch", gitUrl, `refs/tags/v${request.version}:refs/tags/v${request.version}`);
    } catch {
      return fail("The release could not be downloaded from GitHub. Nothing was changed.");
    }
    try {
      await git("merge-base", "--is-ancestor", "HEAD", `v${request.version}`);
    } catch {
      return fail("This server has its own code changes, so the update cannot be applied automatically. Nothing was changed.");
    }
    let enginesSpec = null;
    try {
      const shown = await git("show", `v${request.version}:server/package.json`);
      const pkg = JSON.parse(shown.stdout);
      enginesSpec = pkg.engines && pkg.engines.node ? String(pkg.engines.node) : null;
    } catch {
      return fail("The new version's requirements could not be checked, so the update cannot be applied automatically. Nothing was changed.");
    }
    if (enginesSpec && !satisfiesNodeRange(enginesSpec, process.version)) {
      return fail("The new version needs a different Node.js version, so the update cannot be applied automatically. Nothing was changed.");
    }

    // ---- Changes begin here. ----
    try {
      originalCommit = (await git("rev-parse", "HEAD")).stdout.trim();
    } catch {
      return fail("The current version could not be identified, so the update cannot be applied automatically. Nothing was changed.");
    }
    await report("installing", "Installing the new version.");
    try {
      await git("merge", "--ff-only", `v${request.version}`);
    } catch {
      return fail("The new version could not be installed. Nothing was changed.");
    }
    changed = true;

    // If this check fails, fall through to the outer catch and roll back
    // rather than silently skipping npm ci.
    const diff = await git("diff", "--name-only", originalCommit, "HEAD", "--", "server/package-lock.json");
    const lockChanged = diff.stdout.trim().length > 0;

    if (lockChanged) {
      const current = path.join(settings.root, "server", "node_modules");
      const previous = path.join(settings.root, "server", ".node_modules.previous");
      if (fs.existsSync(current)) {
        if (fs.existsSync(previous)) await fsp.rm(previous, { recursive: true, force: true });
        await fsp.rename(current, previous);
        nodeModulesMoved = true;
      }
      await run("npm", ["ci", "--omit=dev"], { cwd: path.join(settings.root, "server") });
    }

    await report("restarting", "Restarting DRDB with the new version.");
    unstableBaseline = (await readUnstableRestarts()).unstable;
    await run("pm2", ["reload", settings.name]);
    await report("checking", "Checking that the new version is running.");
    await health(request.version);

    // Website last, index.html final.
    const websiteBackup = path.join(stateDir, "previous-website");
    await fsp.rm(websiteBackup, { recursive: true, force: true });
    await fsp.mkdir(stateDir, { recursive: true, mode: 0o700 });
    await fsp.cp(settings.webRoot, websiteBackup, { recursive: true });
    websiteTouched = true;
    await copyExceptIndex(extractDir, settings.webRoot);
    await fsp.cp(path.join(extractDir, "index.html"), path.join(settings.webRoot, "index.html"));
    if (nodeModulesMoved) {
      await fsp.rm(path.join(settings.root, "server", ".node_modules.previous"), { recursive: true, force: true }).catch(() => {});
    }
    return {
      phase: "succeeded",
      message: "DRDB was updated successfully. A backup was made before the update.",
      restart: true,
    };
  } catch (error) {
    if (error && error.beforeChange) return fail(error.message);
    logFailure(changed ? `Installing ${request.version} failed, restoring ${fromVersion}` : "Preparing the update failed", error);
    if (!changed) {
      return fail("The update could not be prepared. Nothing was changed.");
    }
    return rollback();
  } finally {
    if (workDir) await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  loadPm2Settings,
  getCurrentVersion,
  installPm2,
  parseTarNames,
  parseTarTypes,
  isUnsafeTarName,
  checkTarEntries,
  restoreWebsite,
};
