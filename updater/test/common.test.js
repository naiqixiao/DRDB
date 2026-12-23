"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const common = require("../common");
const updater = require("../updater");
const release = require("../release");
const { makeTemp, writeFile, makeFetchImpl } = require("./helpers");

test("version comparison is numeric", () => {
  assert.equal(common.compareVersions("v3.10.0", "v3.9.0"), 1);
  assert.equal(common.compareVersions("v3.9.0", "v3.10.0"), -1);
  assert.equal(common.compareVersions("3.4.1", "v3.4.1"), 0);
  assert.equal(common.parseVersion("3.5.0"), null);
  assert.equal(common.parseVersion("v3.5.0.1"), null);
});

test("node range checking accepts >=24 and rejects impossible ranges", () => {
  assert.equal(common.satisfiesNodeRange(">=24.0.0", "v26.1.0"), true);
  assert.equal(common.satisfiesNodeRange(">=99.0.0", "v26.1.0"), false);
  assert.equal(common.satisfiesNodeRange("^24.0.0", "v24.5.0"), true);
  assert.equal(common.satisfiesNodeRange("*", "v26.1.0"), true);
});

test("node range checking accepts partial versions", () => {
  assert.equal(common.satisfiesNodeRange(">=24", "v26.1.0"), true);
  assert.equal(common.satisfiesNodeRange(">=24", "v23.9.9"), false);
  assert.equal(common.satisfiesNodeRange("^24", "v24.9.0"), true);
  assert.equal(common.satisfiesNodeRange("^24", "v25.0.0"), false);
  assert.equal(common.satisfiesNodeRange("^0.2.3", "v0.2.9"), true);
  assert.equal(common.satisfiesNodeRange("^0.2.3", "v0.3.0"), false);
  assert.equal(common.satisfiesNodeRange("~24.1", "v24.1.9"), true);
  assert.equal(common.satisfiesNodeRange("~24.1", "v24.2.0"), false);
});

test("command timeouts follow the step limits", () => {
  assert.equal(common.commandTimeoutFor("docker", ["compose", "pull", "frontend"]), 30 * 60 * 1000);
  assert.equal(common.commandTimeoutFor("npm", ["ci", "--omit=dev"]), 30 * 60 * 1000);
  assert.equal(common.commandTimeoutFor("git", ["-C", "/x", "fetch", "url", "ref"]), 5 * 60 * 1000);
  assert.equal(common.commandTimeoutFor("docker", ["compose", "up", "-d"]), 5 * 60 * 1000);
  assert.equal(common.commandTimeoutFor("git", ["status"]), 60 * 1000);
  assert.equal(common.commandTimeoutFor("pm2", ["reload", "drdb"]), 60 * 1000);
  assert.equal(common.commandTimeoutFor("docker", ["compose", "exec", "-T", "frontend", "wget"]), 60 * 1000);
});

test("runCommand times out and kills a hung command", async () => {
  await assert.rejects(
    common.runCommand("node", ["-e", "setTimeout(() => {}, 10000)"], { timeoutMs: 50 }),
    (error) => error.timedOut === true
  );
});

test("file downloads default to a 5 minute timeout, not 10 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const dir = await makeTemp(t);
    let settled = false;
    const fetchImpl = (url, options) => new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });
    const outcome = common.downloadFile("https://example.invalid/file", path.join(dir, "file"), { fetchImpl })
      .then(() => { settled = true; return "resolved"; }, (error) => { settled = true; return error; });
    t.mock.timers.tick(11000);
    await Promise.resolve();
    assert.equal(settled, false, "download must not time out after 11 seconds");
    t.mock.timers.tick(5 * 60 * 1000);
    const result = await outcome;
    assert.equal(result.name, "AbortError");
  } finally {
    t.mock.timers.reset();
  }
});

test("waitForHealth succeeds, times out, and stops early on crash loop", async () => {
  let calls = 0;
  await common.waitForHealth({
    expectedVersion: "4.0.0", intervalMs: 5, timeoutMs: 500,
    getVersion: async () => (++calls === 2 ? "4.0.0" : "3.4.1"),
  });
  assert.equal(calls, 2);
  await assert.rejects(
    common.waitForHealth({ expectedVersion: "4.0.0", intervalMs: 5, timeoutMs: 30, getVersion: async () => "3.4.1" }),
    (e) => e.healthTimeout === true
  );
  await assert.rejects(
    common.waitForHealth({
      expectedVersion: "4.0.0", intervalMs: 5, timeoutMs: 5000,
      getVersion: async () => { throw new Error("down"); },
      crashLoopCheck: async () => true,
    }),
    (e) => e.crashLooping === true
  );
});

test("startupInterruptedCheck fails a non-final status and leaves final ones alone", async (t) => {
  const dir = await makeTemp(t);
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ id: "x", phase: "installing", fromVersion: "3.4.1", toVersion: "4.0.0", message: "Installing" }));
  const status = await updater.startupInterruptedCheck(dir);
  assert.equal(status.phase, "failed");
  assert.match(status.message, /interrupted/);
  assert.match(status.message, /administrator/);
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ id: "y", phase: "succeeded", message: "done" }));
  assert.equal(await updater.startupInterruptedCheck(dir), null);
});

test("pollOnce discards malformed and expired requests without installing", async (t) => {
  const dir = await makeTemp(t);
  await writeFile(path.join(dir, "request.json"), "{not json");
  assert.equal(await updater.pollOnce({ stateDir: dir, mode: "docker" }), null);
  assert.equal(fs.existsSync(path.join(dir, "request.json")), false);

  await writeFile(path.join(dir, "request.json"), JSON.stringify({
    id: "old", version: "4.0.0", requestedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
  }));
  assert.equal(await updater.pollOnce({ stateDir: dir, mode: "docker" }), null);
  assert.equal(fs.existsSync(path.join(dir, "request.json")), false);
  const status = JSON.parse(fs.readFileSync(path.join(dir, "status.json"), "utf8"));
  assert.equal(status.phase, "failed");
  assert.match(status.message, /expired/);
});

test("release validation refuses bad tags, wrong version, stale and non-automatic releases", async () => {
  const manifest = { format: 1, version: "4.0.0", automatic: true, reason: "" };
  await assert.rejects(
    release.getValidatedRelease({
      request: { version: "4.0.0" }, currentVersion: "3.4.1",
      fetchImpl: makeFetchImpl({ version: "4.0.0", manifest, release: { tag_name: "release-4" } }),
    }),
    /latest release could not be checked/
  );
  await assert.rejects(
    release.getValidatedRelease({
      request: { version: "9.9.9" }, currentVersion: "3.4.1",
      fetchImpl: makeFetchImpl({ version: "4.0.0", manifest }),
    }),
    /no longer the latest/
  );
  await assert.rejects(
    release.getValidatedRelease({
      request: { version: "4.0.0" }, currentVersion: "4.0.0",
      fetchImpl: makeFetchImpl({ version: "4.0.0", manifest }),
    }),
    /not newer/
  );
  await assert.rejects(
    release.getValidatedRelease({
      request: { version: "4.0.0" }, currentVersion: "3.4.1",
      fetchImpl: makeFetchImpl({ version: "4.0.0", manifest: { ...manifest, automatic: false, reason: "Manual database step." } }),
    }),
    /Manual database step/
  );
});
