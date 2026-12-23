#!/usr/bin/env node
// Builds drdb-update.json for a release. Used by .github/workflows/release.yml.
//   node updater/tools/build-manifest.js check <version>
//   node updater/tools/build-manifest.js build <version> <client archive> <output>
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { compareVersions, parseBareVersion, sha256Buffer, sha256Normalized } = require("../common");

const COMPOSE = "docker-compose.yml";

// Every place that must name the version being released.
function versionProblems(root, version) {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const problems = [];
  for (const file of ["server/package.json", "client/package.json"]) {
    const found = JSON.parse(read(file)).version;
    if (found !== version) problems.push(`${file} says ${found}`);
  }
  const defaults = [...read(COMPOSE).matchAll(/\$\{DRDB_VERSION:-([^}]*)\}/g)].map((match) => match[1]);
  if (defaults.length !== 3 || defaults.some((found) => found !== version)) {
    problems.push(`${COMPOSE} image versions are ${defaults.join(", ") || "missing"}`);
  }
  return problems;
}

// Hashes of the compose file in every earlier release, so the updater can
// tell an untouched file from a customized one.
function previousComposeHashes(root, version) {
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: ["ignore", "pipe", "ignore"] });
  const hashes = new Set();
  for (const tag of git("tag", "--list", "v*").toString().split("\n").filter(Boolean)) {
    if (!parseBareVersion(tag.slice(1)) || compareVersions(tag, version) >= 0) continue;
    try {
      hashes.add(sha256Normalized(git("show", `${tag}:${COMPOSE}`)));
    } catch { /* that release had no compose file */ }
  }
  return [...hashes].sort();
}

function buildManifest(root, version, archive) {
  const policy = JSON.parse(fs.readFileSync(path.join(root, "updater/release-policy.json"), "utf8"));
  if (typeof policy.automatic !== "boolean") throw new Error("release-policy.json needs automatic: true or false.");
  if (!policy.automatic && !policy.reason) throw new Error("release-policy.json needs a reason when automatic is false.");
  const compose = sha256Normalized(fs.readFileSync(path.join(root, COMPOSE)));
  return {
    format: 1,
    version,
    automatic: policy.automatic,
    reason: policy.reason || "",
    clientArchive: { name: path.basename(archive), sha256: sha256Buffer(fs.readFileSync(archive)) },
    compose: {
      name: COMPOSE,
      sha256: compose,
      previous: previousComposeHashes(root, version).filter((hash) => hash !== compose),
    },
  };
}

if (require.main === module) {
  const root = path.resolve(__dirname, "../..");
  const [command, version, archive, output] = process.argv.slice(2);
  if (!parseBareVersion(version)) throw new Error("Give a version such as 3.5.0.");
  if (command === "check") {
    const problems = versionProblems(root, version);
    if (problems.length) {
      console.error(`Release ${version} does not match the code:\n- ${problems.join("\n- ")}`);
      process.exit(1);
    }
    console.log(`Every version is ${version}.`);
  } else if (command === "build" && archive && output) {
    fs.writeFileSync(output, `${JSON.stringify(buildManifest(root, version, archive), null, 2)}\n`);
  } else {
    throw new Error("Usage: build-manifest.js check <version> | build <version> <client archive> <output>");
  }
}

module.exports = { buildManifest, previousComposeHashes, versionProblems };
