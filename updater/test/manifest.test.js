"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { buildManifest, versionProblems } = require("../tools/build-manifest");
const { validateManifest } = require("../release");
const { makeTemp, writeFile, git, sha256, sha256Normalized } = require("./helpers");

const compose = (version, extra = "") => ["backend", "frontend", "updater"]
  .map((name) => `${name}: x/${name}:\${DRDB_VERSION:-${version}}\n`).join("") + extra;

async function repo(t) {
  const root = await makeTemp(t);
  await git(root, "init", "-b", "main");
  await git(root, "config", "user.email", "updater@test.invalid");
  await git(root, "config", "user.name", "Updater Test");
  await git(root, "config", "commit.gpgsign", "false");
  const release = async (version, content) => {
    await writeFile(path.join(root, "docker-compose.yml"), content);
    for (const part of ["server", "client"]) {
      await writeFile(path.join(root, part, "package.json"), JSON.stringify({ version }));
    }
    await writeFile(path.join(root, "updater/release-policy.json"), '{"automatic":true,"reason":""}');
    await git(root, "add", "-A");
    await git(root, "commit", "-m", version);
    await git(root, "tag", `v${version}`);
  };
  await release("1.9.0", compose("1.9.0"));
  await release("1.10.0", compose("1.10.0"));
  await writeFile(path.join(root, "client.tar.gz"), "archive");
  return root;
}

test("manifest lists only earlier compose files and passes the updater's own checks", async (t) => {
  const root = await repo(t);
  const manifest = buildManifest(root, "1.10.0", path.join(root, "client.tar.gz"));
  assert.equal(manifest.clientArchive.sha256, sha256("archive"));
  assert.equal(manifest.compose.sha256, sha256Normalized(compose("1.10.0")));
  assert.deepEqual(manifest.compose.previous, [sha256Normalized(compose("1.9.0"))]);
  assert.equal(validateManifest(manifest, { requireClient: true, requireCompose: true }), manifest);
});

test("a manual release needs a reason", async (t) => {
  const root = await repo(t);
  const policy = path.join(root, "updater/release-policy.json");
  fs.writeFileSync(policy, '{"automatic":false,"reason":""}');
  assert.throws(() => buildManifest(root, "1.10.0", path.join(root, "client.tar.gz")), /reason/);
});

test("version check names every mismatch", async (t) => {
  const root = await repo(t);
  assert.deepEqual(versionProblems(root, "1.10.0"), []);
  assert.equal(versionProblems(root, "2.0.0").length, 3);
});
