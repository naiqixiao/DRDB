"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const pm2 = require("../pm2");
const updater = require("../updater");
const { runCommand } = require("../common");
const { makeTemp, writeFile, writeExecutable, git, tar, makeFetchImpl, sha256 } = require("./helpers");

const OLD = "3.4.1";
const NEW = "4.0.0";

function pkg(version, engines = ">=24.0.0") {
  return JSON.stringify({ name: "DRDB", version, engines: { node: engines } }, null, 2) + "\n";
}

async function setup(t, { lockChanges = true, enginesNew = ">=24.0.0", healthVersion = null } = {}) {
  const rootTmp = await makeTemp(t);
  const root = path.join(rootTmp, "repo");
  const web = path.join(rootTmp, "web");
  const state = path.join(rootTmp, "state");
  const bin = path.join(rootTmp, "bin");
  const origin = path.join(rootTmp, "origin.git");

  await fsp_mkdir(root);
  async function fsp_mkdir(p) { await require("fs/promises").mkdir(p, { recursive: true }); }

  await git(root, "init", "-b", "main");
  await git(root, "config", "user.email", "updater@test.invalid");
  await git(root, "config", "user.name", "Updater Test");
  await git(root, "config", "commit.gpgsign", "false");
  await writeFile(path.join(root, "server", "package.json"), pkg(OLD));
  await writeFile(path.join(root, "server", "package-lock.json"), JSON.stringify({ lockfileVersion: 3, marker: "old" }));
  await writeFile(path.join(root, "server", "app.js"), "console.log('old');\n");
  await writeFile(path.join(root, "server", "node_modules", ".original"), "original\n");
  await git(root, "add", "-A");
  await git(root, "commit", "-m", "old version");
  const oldCommit = (await git(root, "rev-parse", "HEAD")).stdout.trim();

  await writeFile(path.join(root, "server", "package.json"), pkg(NEW, enginesNew));
  if (lockChanges) {
    await writeFile(path.join(root, "server", "package-lock.json"), JSON.stringify({ lockfileVersion: 3, marker: "new" }));
  }
  await writeFile(path.join(root, "server", "app.js"), "console.log('new');\n");
  await git(root, "add", "-A");
  await git(root, "commit", "-m", "new version");
  const newCommit = (await git(root, "rev-parse", "HEAD")).stdout.trim();
  await git(root, "tag", `v${NEW}`);
  await execCloneBare(root, origin);
  async function execCloneBare(src, dest) {
    const { execFile } = require("child_process");
    const { promisify } = require("util");
    await promisify(execFile)("git", ["clone", "--bare", src, dest]);
  }
  await git(root, "checkout", oldCommit);

  await writeFile(path.join(web, "index.html"), "<h1>old</h1>\n");
  await writeFile(path.join(web, "assets", "old.js"), "old\n");

  await writeExecutable(path.join(bin, "npm"), `#!/bin/sh
DIR="$(dirname "$0")"
echo "npm $*" >> "$DIR/npm.log"
if [ -f "$DIR/npm-fail" ]; then exit 1; fi
mkdir -p node_modules
printf 'installed\\n' > node_modules/.installed
exit 0
`);
  await writeExecutable(path.join(bin, "pm2"), `#!/bin/sh
DIR="$(dirname "$0")"
echo "pm2 $*" >> "$DIR/pm2.log"
if [ "$1" = "jlist" ]; then
  if [ -f "$DIR/pm2-jlist" ]; then cat "$DIR/pm2-jlist"; else printf '[{"name":"drdb","pm2_env":{"unstable_restarts":0}}]'; fi
  exit 0
fi
if [ "$1" = "reload" ] && [ -f "$DIR/pm2-fail-reload" ]; then exit 1; fi
exit 0
`);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });

  // Client archive: staging with new index and asset.
  const staging = path.join(rootTmp, "staging");
  await writeFile(path.join(staging, "index.html"), "<h1>new</h1>\n");
  await writeFile(path.join(staging, "assets", "new.js"), "new\n");
  const archivePath = path.join(rootTmp, `drdb-client-${NEW}.tar.gz`);
  await tar(rootTmp, "-czf", archivePath, "-C", staging, ".");
  const archiveBytes = fs.readFileSync(archivePath);

  const manifest = {
    format: 1, version: NEW, automatic: true, reason: "",
    clientArchive: { name: `drdb-client-${NEW}.tar.gz`, sha256: sha256(archiveBytes) },
    compose: { name: "docker-compose.yml", sha256: "0".repeat(64), previous: [] },
  };
  const fetchImpl = makeFetchImpl({
    version: NEW, manifest,
    downloads: { [`drdb-client-${NEW}.tar.gz`]: archiveBytes },
    healthVersion: healthVersion || (() => JSON.parse(fs.readFileSync(path.join(root, "server", "package.json"), "utf8")).version),
  });
  const settings = { root, name: "drdb", webRoot: web, healthUrl: "http://127.0.0.1:3000/api/systemUpdate/version" };
  return { rootTmp, root, web, state, bin, origin, oldCommit, newCommit, manifest, fetchImpl, settings, archiveBytes };
}

function installArgs(fixture, extra = {}) {
  return {
    stateDir: fixture.state,
    request: { id: "req-1", version: NEW, requestedAt: new Date().toISOString() },
    manifest: fixture.manifest,
    fromVersion: OLD,
    report: async () => {},
    run: runCommand,
    fetchImpl: fixture.fetchImpl,
    gitUrl: fixture.origin,
    settings: fixture.settings,
    healthTimeoutMs: 2000,
    healthIntervalMs: 20,
    ...extra,
  };
}

async function headCommit(fixture) {
  return (await git(fixture.root, "rev-parse", "HEAD")).stdout.trim();
}

test("tar entry checks handle GNU and BSD verbose listings via -tzf names", () => {
  const gnuNames = "./index.html\n./assets/app.js\n";
  const gnuTypes = "-rw-r--r-- 1 root root 123 Jan  1 00:00 ./index.html\n-rw-r--r-- 1 root root 45 Jan  1 00:00 ./assets/app.js\n";
  assert.deepEqual(pm2.parseTarNames(gnuNames), ["./index.html", "./assets/app.js"]);
  assert.deepEqual(pm2.parseTarTypes(gnuTypes), ["-", "-"]);
  pm2.checkTarEntries(pm2.parseTarNames(gnuNames), pm2.parseTarTypes(gnuTypes));

  const bsdTypes = "-rw-r--r--@ 1 user staff 123 Jan  1 00:00 ./index.html\n";
  assert.deepEqual(pm2.parseTarTypes(bsdTypes), ["-"]);

  assert.equal(pm2.isUnsafeTarName("../evil"), true);
  assert.equal(pm2.isUnsafeTarName("/etc/passwd"), true);
  assert.equal(pm2.isUnsafeTarName("assets/../evil"), true);
  assert.equal(pm2.isUnsafeTarName("./index.html"), false);
  assert.throws(() => pm2.checkTarEntries(["../evil"], ["-"]), /unsafe path/);
  assert.throws(() => pm2.checkTarEntries(["/abs"], ["-"]), /unsafe path/);
  assert.throws(() => pm2.checkTarEntries(["link"], ["l"]), /link/);
  assert.throws(() => pm2.checkTarEntries(["link"], ["h"]), /link/);
});

test("pm2 git commands run with GIT_TERMINAL_PROMPT=0", async (t) => {
  const fixture = await setup(t);
  const seen = [];
  const fakeRun = async (command, args, options) => {
    seen.push({ command, args, options });
    if (command === "tar" && args[0] === "-tzf") return { stdout: "index.html\n", stderr: "" };
    if (command === "tar" && args[0] === "-tvzf") return { stdout: "-rw-r--r-- 1 u g 1 Jan 1 00:00 index.html\n", stderr: "" };
    if (command === "tar") {
      // Simulate extraction by writing index.html into the -C target.
      const target = args[args.indexOf("-C") + 1];
      await writeFile(path.join(target, "index.html"), "<h1>new</h1>\n");
      return { stdout: "", stderr: "" };
    }
    if (command === "git" && args.includes("status")) return { stdout: " M server/app.js\n", stderr: "" };
    throw new Error(`unexpected ${command} ${args.join(" ")}`);
  };
  const result = await pm2.installPm2(installArgs(fixture, { run: fakeRun }));
  assert.equal(result.phase, "failed");
  const gitCall = seen.find((call) => call.command === "git");
  assert.ok(gitCall);
  assert.equal(gitCall.options.env.GIT_TERMINAL_PROMPT, "0");
});

test("pm2 success merges, installs deps, reloads, updates website and flags restart", async (t) => {
  const fixture = await setup(t);
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "succeeded");
  assert.equal(result.restart, true);
  assert.equal(await headCommit(fixture), fixture.newCommit);
  assert.ok(fs.readFileSync(path.join(fixture.root, "server", "node_modules", ".installed"), "utf8").includes("installed"));
  assert.equal(fs.existsSync(path.join(fixture.root, "server", ".node_modules.previous")), false);
  assert.equal(fs.readFileSync(path.join(fixture.web, "index.html"), "utf8"), "<h1>new</h1>\n");
  assert.ok(fs.existsSync(path.join(fixture.web, "assets", "new.js")));
  assert.ok(fs.existsSync(path.join(fixture.web, "assets", "old.js")), "old hashed assets are kept");
  assert.ok(fs.readFileSync(path.join(fixture.bin, "npm.log"), "utf8").includes("npm ci --omit=dev"));
  assert.ok(fs.readFileSync(path.join(fixture.bin, "pm2.log"), "utf8").includes("pm2 reload drdb"));
});

test("pm2 success without lockfile change skips npm ci", async (t) => {
  const fixture = await setup(t, { lockChanges: false });
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "succeeded");
  assert.equal(fs.existsSync(path.join(fixture.bin, "npm.log")), false);
  assert.ok(fs.existsSync(path.join(fixture.root, "server", "node_modules", ".original")));
});

test("pm2 dirty tracked tree is refused before changing anything", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.root, "server", "app.js"), "local change\n");
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /local code changes/);
  assert.equal(await headCommit(fixture), fixture.oldCommit);
});

test("pm2 untracked files do not block the update", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.root, "server", "scratch.txt"), "untracked\n");
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "succeeded");
});

test("pm2 own code changes are refused", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.root, "server", "app.js"), "local commit\n");
  await git(fixture.root, "add", "-A");
  await git(fixture.root, "commit", "-m", "own change");
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /own code changes/);
});

test("pm2 incompatible engines are refused before changing anything", async (t) => {
  const fixture = await setup(t, { enginesNew: ">=99.0.0" });
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /Node\.js/);
  assert.equal(await headCommit(fixture), fixture.oldCommit);
});

test("pm2 lockfile diff failure rolls back instead of skipping npm ci", async (t) => {
  const fixture = await setup(t);
  const run = async (command, args, options) => {
    if (command === "git" && args.includes("diff")) throw new Error("diff failed");
    return runCommand(command, args, options);
  };
  const result = await pm2.installPm2(installArgs(fixture, { run }));
  assert.equal(result.phase, "rolled_back");
  assert.equal(await headCommit(fixture), fixture.oldCommit);
  assert.equal(fs.existsSync(path.join(fixture.bin, "npm.log")), false);
});

test("pm2 checksum mismatch refuses before changing anything", async (t) => {
  const fixture = await setup(t);
  fixture.manifest.clientArchive.sha256 = "f".repeat(64);
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /checksum/);
  assert.equal(await headCommit(fixture), fixture.oldCommit);
});

test("pm2 npm failure rolls back git and node_modules", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "npm-fail"), "");
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "rolled_back");
  assert.equal(await headCommit(fixture), fixture.oldCommit);
  assert.ok(fs.existsSync(path.join(fixture.root, "server", "node_modules", ".original")));
  assert.equal(fs.existsSync(path.join(fixture.root, "server", ".node_modules.previous")), false);
});

test("pm2 reload failure rolls back", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "pm2-fail-reload"), "");
  // Reload fails for both attempts would make rollback fail; use a one-shot
  // via a wrapper: first reload fails, later succeed.
  await writeExecutable(path.join(fixture.bin, "pm2"), `#!/bin/sh
DIR="$(dirname "$0")"
echo "pm2 $*" >> "$DIR/pm2.log"
if [ "$1" = "jlist" ]; then printf '[{"name":"drdb","pm2_env":{"unstable_restarts":0}}]'; exit 0; fi
if [ "$1" = "reload" ] && [ -f "$DIR/pm2-fail-once" ]; then rm -f "$DIR/pm2-fail-once"; exit 1; fi
exit 0
`);
  await writeFile(path.join(fixture.bin, "pm2-fail-once"), "");
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "rolled_back");
  assert.equal(await headCommit(fixture), fixture.oldCommit);
});

test("pm2 unhealthy new version rolls back and restores website state", async (t) => {
  const fixture = await setup(t, { healthVersion: () => OLD });
  const result = await pm2.installPm2(installArgs(fixture, { healthTimeoutMs: 150 }));
  assert.equal(result.phase, "rolled_back");
  assert.equal(await headCommit(fixture), fixture.oldCommit);
  assert.equal(fs.readFileSync(path.join(fixture.web, "index.html"), "utf8"), "<h1>old</h1>\n");
});

test("pm2 failed rollback reports failure and asks for an administrator", async (t) => {
  const fixture = await setup(t, { healthVersion: () => OLD });
  await writeFile(path.join(fixture.bin, "pm2-fail-reload"), "");
  const result = await pm2.installPm2(installArgs(fixture, { healthTimeoutMs: 150 }));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /administrator/);
});

test("pm2 crash-loop detection uses the pre-reload unstable_restarts baseline", async (t) => {
  const fixture = await setup(t, { healthVersion: () => OLD });
  // First jlist (baseline) reports 5; later calls report 8.
  await writeExecutable(path.join(fixture.bin, "pm2"), `#!/bin/sh
DIR="$(dirname "$0")"
echo "pm2 $*" >> "$DIR/pm2.log"
if [ "$1" = "jlist" ]; then
  if [ ! -f "$DIR/jlist-seen" ]; then touch "$DIR/jlist-seen"; printf '[{"name":"drdb","pm2_env":{"unstable_restarts":5,"status":"online"}}]'; else printf '[{"name":"drdb","pm2_env":{"unstable_restarts":8,"status":"online"}}]'; fi
  exit 0
fi
exit 0
`);
  const started = Date.now();
  const result = await pm2.installPm2(installArgs(fixture, { healthTimeoutMs: 5000 }));
  assert.equal(result.phase, "rolled_back");
  assert.ok(Date.now() - started < 4000, "should stop early on increased unstable_restarts, not wait for timeout");
});

test("pm2 rollback is not blamed for the new version's crashes", async (t) => {
  let fixture;
  let oldVersionPolls = 0;
  // The restored version needs a moment to answer, as a real one does.
  const healthVersion = () => {
    const onDisk = JSON.parse(fs.readFileSync(path.join(fixture.root, "server", "package.json"), "utf8")).version;
    if (onDisk !== OLD) return "starting";
    oldVersionPolls += 1;
    return oldVersionPolls > 2 ? OLD : "starting";
  };
  fixture = await setup(t, { healthVersion });
  await writeExecutable(path.join(fixture.bin, "pm2"), `#!/bin/sh
DIR="$(dirname "$0")"
if [ "$1" = "jlist" ]; then
  if [ ! -f "$DIR/jlist-seen" ]; then touch "$DIR/jlist-seen"; N=0; else N=4; fi
  printf '[{"name":"drdb","pm2_env":{"unstable_restarts":%s,"status":"online"}}]' "$N"
fi
exit 0
`);
  const result = await pm2.installPm2(installArgs(fixture, { healthTimeoutMs: 5000 }));
  assert.equal(result.phase, "rolled_back");
  assert.ok(oldVersionPolls > 2);
});

test("pm2 crash-loop detection treats errored status as crash-looping", async (t) => {
  const fixture = await setup(t, { healthVersion: () => OLD });
  await writeFile(path.join(fixture.bin, "pm2-jlist"), JSON.stringify([{ name: "drdb", pm2_env: { unstable_restarts: 0, status: "errored" } }]));
  const started = Date.now();
  const result = await pm2.installPm2(installArgs(fixture, { healthTimeoutMs: 5000 }));
  assert.equal(result.phase, "rolled_back");
  assert.ok(Date.now() - started < 4000);
});

test("pm2 website copy failing partway rolls back with the old index.html", async (t) => {
  const fixture = await setup(t);
  // New archive has assets/new.js as a directory; the live web root has it
  // as a file, so copying the new site fails partway through.
  const staging = path.join(fixture.rootTmp, "bad-website-staging");
  await writeFile(path.join(staging, "index.html"), "<h1>new</h1>\n");
  await writeFile(path.join(staging, "assets", "new.js", "inner"), "inner\n");
  const archivePath = path.join(fixture.rootTmp, `drdb-client-${NEW}.tar.gz`);
  await tar(fixture.rootTmp, "-czf", archivePath, "-C", staging, ".");
  const bytes = fs.readFileSync(archivePath);
  await writeFile(path.join(fixture.web, "assets", "new.js"), "live file\n");
  fixture.manifest.clientArchive.sha256 = sha256(bytes);
  fixture.fetchImpl = makeFetchImpl({
    version: NEW, manifest: fixture.manifest,
    downloads: { [`drdb-client-${NEW}.tar.gz`]: bytes },
    healthVersion: () => JSON.parse(fs.readFileSync(path.join(fixture.root, "server", "package.json"), "utf8")).version,
  });
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "rolled_back");
  assert.equal(fs.readFileSync(path.join(fixture.web, "index.html"), "utf8"), "<h1>old</h1>\n");
  assert.equal(await headCommit(fixture), fixture.oldCommit);
});

test("pm2 handleRequest reports DRDB not answering when the current version cannot be read", async (t) => {
  const fixture = await setup(t);
  const fetchImpl = async () => { throw new Error("connection refused"); };
  const request = { id: "req-down", version: NEW, requestedAt: new Date().toISOString() };
  const result = await updater.handleRequest(request, {
    mode: "pm2", stateDir: fixture.state, fetchImpl,
    settings: fixture.settings, gitUrl: fixture.origin,
  });
  assert.equal(result.phase, "failed");
  assert.match(result.message, /not answering normally/);
  assert.match(result.message, /Nothing was changed/);
});

test("pm2 loadPm2Settings refuses invalid settings", async (t) => {
  const dir = await makeTemp(t);
  assert.throws(() => pm2.loadPm2Settings({}), /DRDB_PM2_NAME/);
  assert.throws(() => pm2.loadPm2Settings({ DRDB_ROOT: dir, DRDB_PM2_NAME: "x", DRDB_WEB_ROOT: dir }), /index\.html/);
});

test("pm2 archive with a link is refused before changing anything", async (t) => {
  const fixture = await setup(t);
  // Rebuild the client archive with a symlink entry and fix its checksum.
  const staging = path.join(fixture.rootTmp, "link-staging");
  await writeFile(path.join(staging, "index.html"), "<h1>new</h1>\n");
  fs.symlinkSync("/etc/passwd", path.join(staging, "evil-link"));
  const archivePath = path.join(fixture.rootTmp, `drdb-client-${NEW}.tar.gz`);
  await tar(fixture.rootTmp, "-czf", archivePath, "-C", staging, ".");
  const bytes = fs.readFileSync(archivePath);
  fixture.manifest.clientArchive.sha256 = sha256(bytes);
  fixture.fetchImpl = makeFetchImpl({
    version: NEW, manifest: fixture.manifest,
    downloads: { [`drdb-client-${NEW}.tar.gz`]: bytes },
    healthVersion: () => JSON.parse(fs.readFileSync(path.join(fixture.root, "server", "package.json"), "utf8")).version,
  });
  const result = await pm2.installPm2(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /link/);
  assert.equal(await headCommit(fixture), fixture.oldCommit);
});
