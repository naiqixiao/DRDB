"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const docker = require("../docker");
const updater = require("../updater");
const { runCommand } = require("../common");
const { makeTemp, writeFile, writeExecutable, makeFetchImpl, sha256Normalized } = require("./helpers");

const OLD = "3.4.1";
const NEW = "4.0.0";

function fakeDockerScript(newVersion) {
  return `#!/bin/sh
DIR="$(dirname "$0")"
echo "docker $*" >> "$DIR/docker.log"
if [ "$1" = "inspect" ]; then
  if [ -f "$DIR/no-project" ]; then exit 1; fi
  printf 'drdb-test-project\\n'
  exit 0
fi
if [ "$1" != "compose" ]; then exit 1; fi
shift
while [ $# -gt 0 ]; do
  case "$1" in
    --project-directory|-p) shift 2;;
    *) break;;
  esac
done
case "$1" in
  config) [ -f "$DIR/fail-config" ] && exit 1; exit 0;;
  pull) [ -f "$DIR/fail-pull" ] && exit 1; exit 0;;
  up)
    if [ -f "$DIR/fail-up-once" ]; then rm -f "$DIR/fail-up-once"; exit 1; fi
    [ -f "$DIR/fail-up" ] && exit 1
    if [ ! -f "$DIR/unhealthy" ]; then grep '^DRDB_VERSION=' "$DIR/../project/.env" | cut -d= -f2 | tr -d '\r' > "$DIR/health-version"; fi
    exit 0;;
  exec) printf '{"version": "%s"}' "$(cat "$DIR/health-version" 2>/dev/null || printf '${OLD}')"; exit 0;;
  ps) if [ -f "$DIR/restarting" ]; then printf '[{"Service":"backend","Status":"Restarting"}]'; else printf '[]'; fi; exit 0;;
  *) exit 1;;
esac
`;
}

async function setup(t, { envContent = `DB_PASS=secret\nDRDB_VERSION=${OLD}\nTIMEZONE=America/Toronto\n`, composeOld, composeNew } = {}) {
  const root = await makeTemp(t);
  const project = path.join(root, "project");
  const state = path.join(root, "state");
  const bin = path.join(root, "bin");
  composeOld = composeOld || `services:\n  backend:\n    image: example/backend:\${DRDB_VERSION:-${OLD}}\n  frontend:\n    image: example/frontend:\${DRDB_VERSION:-${OLD}}\n`;
  composeNew = composeNew || `services:\n  backend:\n    image: example/backend:\${DRDB_VERSION:-${NEW}}\n  frontend:\n    image: example/frontend:\${DRDB_VERSION:-${NEW}}\n`;
  await writeFile(path.join(project, ".env"), envContent);
  await writeFile(path.join(project, "docker-compose.yml"), composeOld);
  await writeFile(path.join(bin, "health-version"), OLD);
  await writeExecutable(path.join(bin, "docker"), fakeDockerScript(NEW));
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });
  const manifest = {
    format: 1, version: NEW, automatic: true, reason: "",
    compose: { name: "docker-compose.yml", sha256: sha256Normalized(composeNew), previous: [sha256Normalized(composeOld)] },
  };
  const fetchImpl = makeFetchImpl({
    version: NEW, manifest,
    downloads: { "docker-compose.yml": Buffer.from(composeNew) },
  });
  return { root, project, state, bin, composeOld, composeNew, manifest, fetchImpl };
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
    healthTimeoutMs: 2000,
    healthIntervalMs: 20,
    projectDir: fixture.project,
    ...extra,
  };
}

function dockerLog(fixture) {
  const file = path.join(fixture.bin, "docker.log");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

function assertNoForbidden(fixture) {
  const log = dockerLog(fixture);
  for (const forbidden of ["database", " down ", "--volumes", "--remove-orphans", " prune ", " rm ", "docker rm"]) {
    assert.ok(!log.includes(forbidden), `forbidden call found: ${forbidden} in ${log}`);
  }
  for (const line of log.split("\n").filter(Boolean)) {
    if (line.includes(" compose ")) {
      assert.ok(line.includes("--project-directory"), line);
      assert.ok(line.includes("-p drdb-test-project"), line);
    }
  }
}

test("setEnvVersion appends with CRLF on CRLF files and LF on LF files", () => {
  assert.equal(
    docker.setEnvVersion("A=1\r\nB=2", "4.0.0"),
    "A=1\r\nB=2\r\nDRDB_VERSION=4.0.0\r\n"
  );
  assert.equal(
    docker.setEnvVersion("A=1\nB=2", "4.0.0"),
    "A=1\nB=2\nDRDB_VERSION=4.0.0\n"
  );
  assert.equal(
    docker.setEnvVersion("A=1\r\nDRDB_VERSION=3.4.1\r\n", "4.0.0"),
    "A=1\r\nDRDB_VERSION=4.0.0\r\n"
  );
});

test("docker success updates version, replaces compose from previous hash, pulls before up", async (t) => {
  const fixture = await setup(t);
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "succeeded");
  const env = fs.readFileSync(path.join(fixture.project, ".env"), "utf8");
  assert.equal(env, `DB_PASS=secret\nDRDB_VERSION=${NEW}\nTIMEZONE=America/Toronto\n`);
  assert.equal(fs.readFileSync(path.join(fixture.project, "docker-compose.yml"), "utf8"), fixture.composeNew);
  const log = dockerLog(fixture);
  assert.ok(log.indexOf(" config ") < log.indexOf(" pull "));
  assert.ok(log.indexOf(" pull ") < log.indexOf(" up "));
  assert.ok(log.includes("pull frontend backend"));
  assert.ok(log.includes("up -d --no-deps --no-build frontend backend"));
  assertNoForbidden(fixture);
});

test("docker compose unchanged when hash already matches manifest", async (t) => {
  const fixture = await setup(t);
  fixture.manifest.compose = {
    name: "docker-compose.yml", sha256: sha256Normalized(fixture.composeOld), previous: [],
  };
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "succeeded");
  assert.equal(fs.readFileSync(path.join(fixture.project, "docker-compose.yml"), "utf8"), fixture.composeOld);
});

test("docker customized compose is refused before changing anything", async (t) => {
  const fixture = await setup(t);
  fixture.manifest.compose.previous = [];
  const beforeEnv = fs.readFileSync(path.join(fixture.project, ".env"), "utf8");
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /customized/);
  assert.equal(fs.readFileSync(path.join(fixture.project, ".env"), "utf8"), beforeEnv);
  assert.equal(fs.readFileSync(path.join(fixture.project, "docker-compose.yml"), "utf8"), fixture.composeOld);
  assert.ok(!dockerLog(fixture).includes(" pull "));
});

test("docker failed config restores files and does not pull", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "fail-config"), "");
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.ok(fs.readFileSync(path.join(fixture.project, ".env"), "utf8").includes(`DRDB_VERSION=${OLD}`));
  assert.equal(fs.readFileSync(path.join(fixture.project, "docker-compose.yml"), "utf8"), fixture.composeOld);
  assert.ok(!dockerLog(fixture).includes(" pull "));
});

test("docker missing configuration is refused before changing anything", async (t) => {
  const fixture = await setup(t);
  fs.unlinkSync(path.join(fixture.project, ".env"));
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.ok(!dockerLog(fixture).includes(" pull "));
});

test("docker failed pull restores files and leaves DRDB running", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "fail-pull"), "");
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /still running/);
  assert.ok(fs.readFileSync(path.join(fixture.project, ".env"), "utf8").includes(`DRDB_VERSION=${OLD}`));
  assert.equal(fs.readFileSync(path.join(fixture.project, "docker-compose.yml"), "utf8"), fixture.composeOld);
  assert.ok(!dockerLog(fixture).includes(" up "));
});

test("docker failed up rolls back to previous version", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "fail-up-once"), "");
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "rolled_back");
  assert.ok(fs.readFileSync(path.join(fixture.project, ".env"), "utf8").includes(`DRDB_VERSION=${OLD}`));
  assert.equal(fs.readFileSync(path.join(fixture.project, "docker-compose.yml"), "utf8"), fixture.composeOld);
  // Second up is the rollback attempt.
  assert.equal(dockerLog(fixture).split("\n").filter((l) => l.includes(" up ")).length, 2);
});

test("docker crash-loop detection needs 3 consecutive restarting sightings", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "unhealthy"), "");
  await writeFile(path.join(fixture.bin, "restarting"), "");
  const started = Date.now();
  const result = await docker.installDocker(installArgs(fixture, { healthTimeoutMs: 5000 }));
  assert.equal(result.phase, "rolled_back");
  assert.ok(Date.now() - started < 4000, "should stop early, not wait for the health timeout");
  assert.ok(dockerLog(fixture).split("\n").filter((l) => l.includes(" ps ")).length >= 3);
});

test("docker unhealthy new version rolls back", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "unhealthy"), "");
  const result = await docker.installDocker(installArgs(fixture, { healthTimeoutMs: 150 }));
  assert.equal(result.phase, "rolled_back");
  assert.ok(fs.readFileSync(path.join(fixture.project, ".env"), "utf8").includes(`DRDB_VERSION=${OLD}`));
});

test("docker failed rollback reports failure and asks for an administrator", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "fail-up"), "");
  // First up fails and rollback up fails too.
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /administrator/);
});

test("docker checksum mismatch refuses before changing anything", async (t) => {
  const fixture = await setup(t);
  fixture.fetchImpl = makeFetchImpl({
    version: NEW, manifest: fixture.manifest,
    downloads: { "docker-compose.yml": Buffer.from("tampered compose") },
  });
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /checksum/);
  assert.ok(fs.readFileSync(path.join(fixture.project, ".env"), "utf8").includes(`DRDB_VERSION=${OLD}`));
});

test("docker missing project name is refused", async (t) => {
  const fixture = await setup(t);
  await writeFile(path.join(fixture.bin, "no-project"), "");
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /identified/);
});

test(".env keeps all other lines, CRLF endings, and a missing final newline", async (t) => {
  const envContent = "DB_PASS=secret\r\nDRDB_VERSION=3.4.1\r\nTIMEZONE=America/Toronto";
  const fixture = await setup(t, { envContent });
  const result = await docker.installDocker(installArgs(fixture));
  assert.equal(result.phase, "succeeded");
  assert.equal(
    fs.readFileSync(path.join(fixture.project, ".env"), "utf8"),
    `DB_PASS=secret\r\nDRDB_VERSION=${NEW}\r\nTIMEZONE=America/Toronto`
  );
});

test("docker restore failure after rejected config asks for an administrator", async (t) => {
  const fixture = await setup(t);
  const envFile = path.join(fixture.project, ".env");
  t.after(async () => { await fsp_chmod(envFile); });
  async function fsp_chmod(file) { if (fs.existsSync(file)) await require("fs/promises").chmod(file, 0o644); }
  const run = async (command, args, options) => {
    if (args && args.includes("config")) {
      await require("fs/promises").chmod(envFile, 0o444);
      throw new Error("config rejected");
    }
    return runCommand(command, args, options);
  };
  const result = await docker.installDocker(installArgs(fixture, { run }));
  assert.equal(result.phase, "failed");
  assert.match(result.message, /administrator/);
  assert.match(result.message, /configuration files/);
});

test("docker handleRequest reports DRDB not answering when the current version cannot be read", async (t) => {
  const fixture = await setup(t);
  const run = async (command, args, options) => {
    if (args && args.includes("exec")) throw new Error("exec failed");
    return runCommand(command, args, options);
  };
  const request = { id: "req-down", version: NEW, requestedAt: new Date().toISOString() };
  const result = await updater.handleRequest(request, {
    mode: "docker", stateDir: fixture.state, run,
    fetchImpl: fixture.fetchImpl, projectDir: fixture.project,
  });
  assert.equal(result.phase, "failed");
  assert.match(result.message, /not answering normally/);
  assert.match(result.message, /Nothing was changed/);
});

test("handleRequest discovers the project, validates, and writes final status", async (t) => {
  const fixture = await setup(t);
  const request = { id: "req-handle", version: NEW, requestedAt: new Date().toISOString() };
  await writeFile(path.join(fixture.state, "request.json"), JSON.stringify(request));
  const result = await updater.handleRequest(request, {
    mode: "docker", stateDir: fixture.state, run: runCommand,
    fetchImpl: fixture.fetchImpl, projectDir: fixture.project,
    healthTimeoutMs: 2000, healthIntervalMs: 20,
  });
  assert.equal(result.phase, "succeeded");
  assert.equal(result.fromVersion, OLD);
  assert.equal(fs.existsSync(path.join(fixture.state, "request.json")), false);
  assertNoForbidden(fixture);
});
