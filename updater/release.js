"use strict";

const {
  fetchJsonWithTimeout,
  downloadFile,
  sha256File,
  compareVersions,
  parseVersion,
  parseBareVersion,
  refusal,
  DOWNLOAD_TIMEOUT_MS,
} = require("./common");

const REPO_OWNER = "naiqixiao";
const REPO_NAME = "DRDB";
const RELEASE_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const DOWNLOAD_BASE_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download`;
const GIT_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}.git`;

function assetUrl(tag, name) {
  if (typeof name !== "string" || !name || name.includes("/") || name.includes("\\") || name.split("/").includes("..")) {
    throw refusal("The release contains an unsafe file name.");
  }
  return `${DOWNLOAD_BASE_URL}/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

async function fetchLatestRelease(options = {}) {
  let release;
  try {
    release = await fetchJsonWithTimeout(options.releaseUrl || RELEASE_URL, {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
      headers: { Accept: "application/vnd.github+json" },
    });
  } catch {
    throw refusal("The latest release could not be checked. Nothing was changed.");
  }
  if (!release || !parseVersion(release.tag_name)) {
    throw refusal("The latest release could not be checked. Nothing was changed.");
  }
  return release;
}

async function fetchManifest(tag, options = {}) {
  let manifest;
  try {
    manifest = await fetchJsonWithTimeout(assetUrl(tag, "drdb-update.json"), {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
  } catch {
    throw refusal("The update information for this release is not ready yet. Nothing was changed.");
  }
  return manifest;
}

function isHex(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
}

function validateManifest(manifest, { requireClient = false, requireCompose = false } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw refusal("The update information for this release is not valid. Nothing was changed.");
  }
  if (manifest.format !== 1) {
    throw refusal("The update information for this release is not valid. Nothing was changed.");
  }
  if (!parseBareVersion(manifest.version)) {
    throw refusal("The update information for this release is not valid. Nothing was changed.");
  }
  if (manifest.automatic !== true) {
    const reason = typeof manifest.reason === "string" && manifest.reason.trim()
      ? manifest.reason.trim()
      : "This release needs manual steps.";
    throw refusal(`${reason} Nothing was changed.`);
  }
  if (requireClient) {
    const a = manifest.clientArchive;
    if (!a || typeof a.name !== "string" || !a.name.endsWith(".tar.gz") || !isHex(a.sha256)) {
      throw refusal("The release is missing its client files. Nothing was changed.");
    }
  }
  if (requireCompose) {
    const c = manifest.compose;
    if (!c || c.name !== "docker-compose.yml" || !isHex(c.sha256) ||
        !Array.isArray(c.previous) || !c.previous.every(isHex)) {
      throw refusal("The release is missing its compose file. Nothing was changed.");
    }
  }
  return manifest;
}

async function downloadAndVerify(asset, destination, options = {}) {
  let url;
  try {
    url = assetUrl(options.tag, asset.name);
  } catch (error) {
    throw error;
  }
  let actual;
  try {
    actual = await downloadFile(url, destination, {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS,
    });
  } catch {
    throw refusal("A release file could not be downloaded. Nothing was changed.");
  }
  const verified = actual === String(asset.sha256).toLowerCase() ||
    (await sha256File(destination).catch(() => "")) === String(asset.sha256).toLowerCase();
  if (!verified) {
    throw refusal("A downloaded release file did not match its expected checksum. Nothing was changed.");
  }
  return destination;
}

function validateAgainstRequest({ request, release, manifest, currentVersion, requireClient, requireCompose }) {
  const parsed = parseVersion(release.tag_name);
  if (!parsed) throw refusal("The latest release could not be checked. Nothing was changed.");
  const version = parsed.join(".");
  if (!parseBareVersion(currentVersion)) {
    throw refusal("The current version could not be determined. Nothing was changed.");
  }
  if (request.version !== version) {
    throw refusal("This update is no longer the latest available version. Nothing was changed.");
  }
  if (compareVersions(version, currentVersion) <= 0) {
    throw refusal("The latest release is not newer than the version already running. Nothing was changed.");
  }
  validateManifest(manifest, { requireClient, requireCompose });
  if (manifest.version !== version) {
    throw refusal("The update information does not match the latest release. Nothing was changed.");
  }
  return { tag: release.tag_name, version, manifest, release };
}

async function getValidatedRelease({ request, currentVersion, requireClient, requireCompose, ...options }) {
  const release = await fetchLatestRelease(options);
  const manifest = await fetchManifest(release.tag_name, options);
  return validateAgainstRequest({ request, release, manifest, currentVersion, requireClient, requireCompose });
}

module.exports = {
  REPO_OWNER,
  REPO_NAME,
  RELEASE_URL,
  DOWNLOAD_BASE_URL,
  GIT_URL,
  assetUrl,
  fetchLatestRelease,
  fetchManifest,
  validateManifest,
  downloadAndVerify,
  validateAgainstRequest,
  getValidatedRelease,
};
