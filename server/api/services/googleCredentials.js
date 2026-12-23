const fs = require("fs");
const path = require("path");

// The OAuth client file used by every lab. The path stays relative to the
// working directory so the demo and Docker volumes keep working, and the
// existing readers of the file are unchanged.
const DEFAULT_PATH = "api/google/general/credentials.json";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const MAX_BYTES = 20 * 1024;
const VERIFY_TIMEOUT_MS = 10000;
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

class GoogleCredentialsError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const fail = (message, status = 400) => {
  throw new GoogleCredentialsError(message, status);
};

function isGoogleHost(hostname) {
  return ["googleapis.com", "accounts.google.com"].some(
    (base) => hostname === base || hostname.endsWith("." + base)
  );
}

function checkGoogleUri(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`The ${label} in the file is not a valid address.`);
  }
  if (url.protocol !== "https:" || !isGoogleHost(url.hostname)) {
    fail(`The ${label} in the file must be an https Google address.`);
  }
  return url.toString();
}

// Parses and strictly validates a downloaded OAuth client file. Returns the
// normalized config (known Google fields only). Throws a
// GoogleCredentialsError with a plain message for common mistakes.
function parseAndValidate(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    fail("No file contents were sent. Choose the JSON file downloaded from Google Cloud Console.");
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_BYTES) {
    fail("The file is too large to be an OAuth client file (at most 20 KB). Choose the JSON file downloaded from Google Cloud Console.");
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    if (/^\s*AIza[\w-]+\s*$/.test(rawText)) {
      fail("This looks like a Google API key, not an OAuth client file. In Google Cloud Console, create an OAuth client ID and download its JSON file.");
    }
    fail("This file is not valid JSON. Choose the JSON file downloaded from Google Cloud Console.");
  }
  if (typeof parsed === "string") {
    fail("This looks like a Google API key, not an OAuth client file. In Google Cloud Console, create an OAuth client ID and download its JSON file.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    fail("This file does not contain an OAuth client. Choose the JSON file downloaded from Google Cloud Console.");
  }
  if (parsed.type === "service_account") {
    fail("This is a service account key, not an OAuth client file. DRDB needs an OAuth client ID downloaded from Google Cloud Console.");
  }
  if (parsed.access_token || parsed.refresh_token || parsed.expires_in) {
    fail("This looks like a saved token file, not an OAuth client file. Choose the OAuth client ID JSON file downloaded from Google Cloud Console.");
  }
  if ("api_key" in parsed) {
    fail("This looks like an API key, not an OAuth client file. In Google Cloud Console, create an OAuth client ID and download its JSON file.");
  }
  const types = ["web", "installed"].filter((type) => parsed[type]);
  if (types.length === 0) {
    fail("The file has no \"web\" or \"installed\" OAuth client. Choose the JSON file downloaded from Google Cloud Console.");
  }
  if (types.length > 1) {
    fail("The file contains both a \"web\" and an \"installed\" client. Choose a file with exactly one OAuth client.");
  }
  const type = types[0];
  const config = parsed[type];
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    fail(`The "${type}" section of the file is not valid. Choose the JSON file downloaded from Google Cloud Console.`);
  }
  if (typeof config.client_id !== "string" || !config.client_id.endsWith(".apps.googleusercontent.com")) {
    fail("The client ID in the file is missing or is not a Google OAuth client ID.");
  }
  if (typeof config.client_secret !== "string" || !config.client_secret.trim()) {
    fail("The client secret in the file is missing. Download the JSON file again from Google Cloud Console.");
  }
  if (!Array.isArray(config.redirect_uris) || config.redirect_uris.length === 0) {
    fail("The file lists no redirect addresses. Add a redirect URI in Google Cloud Console and download the JSON file again.");
  }
  const redirectUris = config.redirect_uris.map((uri) => {
    let url;
    try {
      url = new URL(uri);
    } catch {
      fail(`The redirect address "${uri}" in the file is not valid.`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      fail(`The redirect address "${uri}" in the file must be a plain http or https address.`);
    }
    // Google compares redirect addresses exactly, so keep the original text.
    return uri;
  });
  const normalized = {
    type,
    client_id: config.client_id,
    client_secret: config.client_secret,
    redirect_uris: redirectUris,
  };
  if (config.project_id !== undefined) {
    if (typeof config.project_id !== "string" || !config.project_id.trim()) {
      fail("The project ID in the file is not valid.");
    }
    normalized.project_id = config.project_id;
  }
  for (const key of ["auth_uri", "token_uri"]) {
    if (config[key] !== undefined) normalized[key] = checkGoogleUri(config[key], key);
  }
  return normalized;
}

function safeSummary(config) {
  return {
    type: config.type,
    projectId: config.project_id || null,
    clientId: config.client_id,
    redirectUris: [...config.redirect_uris],
  };
}

// Warnings about whether this client will sign in on the page that is
// being used now. Installing is still allowed when a warning applies.
function redirectWarnings(config, origin) {
  let originUrl;
  try {
    originUrl = new URL(origin);
  } catch {
    return [];
  }
  if (config.type === "installed") {
    if (!LOOPBACK_HOSTS.includes(originUrl.hostname)) {
      return [
        "This \"installed\" (desktop) client only signs in automatically on localhost. " +
          "On this address, sign-in needs a \"web\" client instead.",
      ];
    }
    return [];
  }
  const expected = originUrl.origin + "/oauth/callback";
  if (!config.redirect_uris.includes(expected)) {
    return [
      `The address ${expected} is not in this client's Authorized redirect URIs. ` +
        `Add ${expected} in Google Cloud Console, then download the JSON file again.`,
    ];
  }
  return [];
}

// Asks Google (at a fixed address, never one from the file) whether this
// client exists, using a deliberately invalid authorization code. No real
// sign-in happens and no email is sent.
async function verifyWithGoogle(config, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") {
    fail("Could not verify this file with Google because the server has no network access. Nothing was saved.", 502);
  }
  const body = new URLSearchParams({
    client_id: config.client_id,
    client_secret: config.client_secret,
    grant_type: "authorization_code",
    code: "drdb-verification-probe",
    redirect_uri: config.redirect_uris[0],
  });
  let response;
  try {
    response = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
  } catch {
    fail("Could not verify this file with Google because the server could not reach Google. Check the server's network connection and try again. Nothing was saved.", 502);
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const error = payload?.error;
  if (error === "invalid_grant" || error === "redirect_uri_mismatch") return;
  if (error === "invalid_client" || error === "unauthorized_client") {
    fail("Google does not recognise this client. Check that the file was downloaded from the correct Google Cloud project and try again. Nothing was saved.");
  }
  fail("Could not verify this file with Google. Check the server's network connection and try again. Nothing was saved.", 502);
}

// Safe, secret-free view of the currently installed file. A file that is
// present but not valid is reported as such, never as "not installed".
function readInstalledStatus(filePath = DEFAULT_PATH) {
  if (!fs.existsSync(filePath)) return { installed: false };
  try {
    const text = fs.readFileSync(filePath, "utf8");
    const config = parseAndValidate(text);
    return { installed: true, ...safeSummary(config), installedAt: fs.statSync(filePath).mtime.toISOString() };
  } catch {
    return { installed: true, invalid: true };
  }
}

// Atomically replaces the installed file: write a temporary file in the
// same folder, keep the previous file once as a backup, then rename.
// A failed write leaves the installed file as it was.
function saveCredentials(filePath, config) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.credentials.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, JSON.stringify({ [config.type]: {
      client_id: config.client_id,
      ...(config.project_id ? { project_id: config.project_id } : {}),
      ...(config.auth_uri ? { auth_uri: config.auth_uri } : {}),
      ...(config.token_uri ? { token_uri: config.token_uri } : {}),
      client_secret: config.client_secret,
      redirect_uris: config.redirect_uris,
    } }, null, 2), { mode: 0o600 });
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath + ".bak", { force: true });
      fs.writeFileSync(filePath + ".bak", fs.readFileSync(filePath), { mode: 0o600 });
    }
    fs.renameSync(tmpPath, filePath);
    fs.chmodSync(filePath, 0o600);
  } catch {
    try { fs.unlinkSync(tmpPath); } catch { /* temporary file already gone */ }
    fail("Could not save the credentials file on the server. The installed file was left as it was.", 500);
  }
}

// Validate and verify only. Nothing is saved.
async function checkCredentials(rawText, { origin = "", fetchImpl = globalThis.fetch } = {}) {
  const config = parseAndValidate(rawText);
  await verifyWithGoogle(config, fetchImpl);
  return { ok: true, ...safeSummary(config), warnings: redirectWarnings(config, origin) };
}

// Validate and verify again (never trusting an earlier browser check),
// refuse a different client ID unless explicitly confirmed, then save.
async function installCredentials(rawText, { origin = "", filePath = DEFAULT_PATH, confirm = false, fetchImpl = globalThis.fetch } = {}) {
  const config = parseAndValidate(rawText);
  await verifyWithGoogle(config, fetchImpl);
  const current = readInstalledStatus(filePath);
  if (current.installed && current.clientId !== config.client_id && !confirm) {
    const error = new GoogleCredentialsError(
      current.invalid ? "The installed file cannot be read, so DRDB cannot tell whether this is the same Google client. If it is not, all Google accounts will have to be connected again. Confirm to replace it." : "This file uses a different Google client than the one installed. All lab, admin and training Google accounts will have to be connected again. Confirm to replace it.",
      409
    );
    error.needsConfirmation = true;
    throw error;
  }
  saveCredentials(filePath, config);
  const installation = !current.installed ? "initial" : current.clientId === config.client_id ? "same" : "replaced";
  return { ok: true, installation, ...readInstalledStatus(filePath), warnings: redirectWarnings(config, origin) };
}

module.exports = {
  DEFAULT_PATH,
  TOKEN_URL,
  MAX_BYTES,
  GoogleCredentialsError,
  parseAndValidate,
  safeSummary,
  redirectWarnings,
  verifyWithGoogle,
  readInstalledStatus,
  saveCredentials,
  checkCredentials,
  installCredentials,
};
