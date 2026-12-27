// Prepare this process to run DRDB against a demo database. Require this
// before any other DRDB module.
//
// Two modes:
//   fake (default)       Google is simulated by fakeGoogle.js. Database DRDB_DEMO,
//                        working folder demo/runtime.
//   real (DEMO_GOOGLE=real)  Real Google APIs with accounts you connect in
//                        Settings. Database DRDB_DEMO_GOOGLE, working folder
//                        demo/runtime-real.
//
// Safety: the process works from its runtime folder, so DRDB reads credentials
// and tokens there, never the lab tokens in server/api/google. In fake mode
// every OAuth2 request is answered locally. In real mode only the OAuth client
// (credentials.json) is copied; lab tokens come from signing in to the demo.
const fs = require("fs");
const path = require("path");

const SERVER = path.join(__dirname, "..");
const REAL = process.env.DEMO_GOOGLE === "real";
const RUNTIME = path.join(__dirname, REAL ? "runtime-real" : "runtime");
const PREPARED = path.join(RUNTIME, "prepared.json");

function readPrepared() {
  try {
    return JSON.parse(fs.readFileSync(PREPARED, "utf8"));
  } catch {
    return null;
  }
}

function demoDatabase(name, real) {
  const base = real ? "DRDB_DEMO_GOOGLE" : "DRDB_DEMO";
  const db = name || base;
  if (!/^DRDB_DEMO(?:_[a-z0-9]+)*$/i.test(db) || db.length > 64 ||
      /^DRDB_DEMO_GOOGLE(?:_|$)/i.test(db) !== real) {
    throw new Error(`Use ${base} or a dedicated ${base}_... database for this demo.`);
  }
  return db;
}

// Texting in the demo uses the in-memory fake Twilio, never real credentials.
// Real-Google mode keeps texting off. Fake mode turns it on unless DEMO_SMS=off.
function applySmsEnv(real) {
  if (real) {
    process.env.SMS_ENABLED = "false";
    return;
  }
  process.env.SMS_ENABLED = process.env.DEMO_SMS === "off" ? "false" : "true";
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("TWILIO_")) delete process.env[key];
  }
}

// WhatsApp in the demo uses the in-memory fake Meta, never real credentials.
// Real-Google mode forces it off. Fake mode turns it on unless DEMO_WHATSAPP=off.
function applyWhatsAppEnv(real) {
  if (real) {
    process.env.WHATSAPP_ENABLED = "false";
  } else {
    process.env.WHATSAPP_ENABLED = process.env.DEMO_WHATSAPP === "off" ? "false" : "true";
  }
  for (const key of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_PUBLIC_URL"]) {
    delete process.env[key];
  }
}

function configureEnv() {
  require("dotenv").config({ path: path.join(SERVER, ".env") });
  applySmsEnv(REAL);
  applyWhatsAppEnv(REAL);
  process.env.DB_NAME = demoDatabase(process.env.DEMO_DB_NAME, REAL);
  // A demo login must never be accepted by a normal DRDB process.
  process.env.JWT_KEY = require("crypto").randomBytes(32).toString("hex");
  process.env.DB_HOST = process.env.DEMO_DB_HOST || "localhost";
  process.env.URL = process.env.DEMO_URL || "http://localhost:5173";
  process.env.FRONTEND_URL = `${process.env.URL},http://localhost:${process.env.PORT || 3000}`;
  if (REAL) {
    // Only the lab you connect is tracked; the others have no Google account.
    process.env.FAMILY_EMAIL_TRACKING_LABS = (readPrepared()?.trackingLabs || []).join(",");
  } else {
    const labsDir = path.join(RUNTIME, "api/google/labs");
    const labs = fs.existsSync(labsDir) ? fs.readdirSync(labsDir).map((d) => Number(d.replace("lab", ""))).filter(Boolean) : [];
    process.env.FAMILY_EMAIL_TRACKING_LABS = labs.join(",");
  }
  // Keep the demo away from any configured AI endpoint unless asked.
  if (!process.env.DEMO_KEEP_AI) {
    process.env.AI_OPENING_ENABLED = "false";
    process.env.AI_EMAIL_ENABLED = "false";
    process.env.AI_FAMILY_SUMMARY_ENABLED = "false";
  }
}

function useRuntimeDir() {
  fs.mkdirSync(path.join(RUNTIME, "api/google/general"), { recursive: true });
  fs.mkdirSync(path.join(RUNTIME, "api/google/labs"), { recursive: true });
  process.chdir(RUNTIME);
}

/** Fake mode: fake credentials and one token per lab, with the lab's mailbox address. */
function writeCredentials(labs) {
  const google = path.join(RUNTIME, "api/google");
  fs.rmSync(path.join(google, "labs"), { recursive: true, force: true });
  fs.mkdirSync(path.join(google, "general"), { recursive: true });
  const scope = [
    "https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/forms.body", "https://www.googleapis.com/auth/forms.responses.readonly",
  ].join(" ");
  const token = (account) => JSON.stringify({
    access_token: `demo-${account}`, refresh_token: "demo-refresh", token_type: "Bearer",
    expiry_date: Date.now() + 10 * 365 * 24 * 3600 * 1000, scope, demo_account: account,
  }, null, 1);
  fs.writeFileSync(path.join(google, "general/credentials.json"), JSON.stringify({
    web: { client_id: "demo-client.apps.example.org", client_secret: "demo-secret", redirect_uris: ["http://localhost:5173/oauth/callback/"] },
  }, null, 1));
  fs.writeFileSync(path.join(google, "general/token.json"), token("drdb-admin@example.org"));
  for (const lab of labs) {
    fs.mkdirSync(path.join(google, `labs/lab${lab.id}`), { recursive: true });
    fs.writeFileSync(path.join(google, `labs/lab${lab.id}/token.json`), token(lab.Email.toLowerCase()));
  }
}

/** Real mode: copy only the OAuth client. Lab tokens come from signing in to the demo. */
function copyRealCredentials() {
  const source = path.join(SERVER, "api/google/general/credentials.json");
  if (!fs.existsSync(source)) throw new Error(`No OAuth client at ${source}. See the Google setup section of README.md.`);
  const google = path.join(RUNTIME, "api/google");
  fs.rmSync(path.join(google, "labs"), { recursive: true, force: true });
  fs.mkdirSync(path.join(google, "labs"), { recursive: true });
  fs.mkdirSync(path.join(google, "general"), { recursive: true });
  fs.copyFileSync(source, path.join(google, "general/credentials.json"));
  fs.rmSync(path.join(google, "general/token.json"), { force: true });
}

function patchGoogle() {
  const fake = require("./fakeGoogle");
  const fromServer = (name) => require(require.resolve(name, { paths: [SERVER] }));

  const { google } = fromServer("googleapis");
  const proto = google.auth.OAuth2.prototype;
  proto.request = async function request(opts) {
    return fake.handle(this.credentials, opts);
  };
  proto.getRequestHeaders = async function () {
    return { Authorization: `Bearer ${this.credentials?.access_token || "none"}` };
  };
  proto.getAccessToken = async function () {
    return { token: this.credentials?.access_token, res: null };
  };
  proto.refreshAccessToken = async function () {
    return { credentials: this.credentials, res: null };
  };
  proto.getToken = async function () {
    throw new Error("Google sign-in is disabled in the demo; the fake accounts are already connected.");
  };

  // googleFormsOffer.js fetches the public form page with node-fetch.
  const fetchPath = require.resolve("node-fetch", { paths: [SERVER] });
  const realFetch = require(fetchPath);
  const demoFetch = function (url, options) {
    const html = fake.responderHtml(String(url?.url || url));
    if (html === undefined) return realFetch(url, options);
    return Promise.resolve(new realFetch.Response(html || "Not found", { status: html ? 200 : 404 }));
  };
  Object.assign(demoFetch, realFetch);
  demoFetch.default = demoFetch;
  require.cache[fetchPath].exports = demoFetch;
}

/** Fake mode only: install the in-memory fake Twilio. In real-Google mode
 * nothing is installed, so every text call is refused with SMS_DISABLED. */
function installFakeTwilio() {
  if (REAL) return false;
  const { installProvider } = require("../api/services/sms/twilioClient");
  installProvider(require("./fakeTwilio"));
  return true;
}

/** Fake mode only: install the in-memory fake WhatsApp (Meta). In
 * real-Google mode nothing is installed, so every WhatsApp call is refused. */
function installFakeWhatsApp() {
  if (REAL) return false;
  const { installProvider } = require("../api/services/whatsapp/whatsappClient");
  installProvider(require("./fakeWhatsApp"));
  return true;
}

function install() {
  configureEnv();
  useRuntimeDir();
  if (!REAL) {
    patchGoogle();
    installFakeTwilio();
    installFakeWhatsApp();
  }
}

module.exports = { demoDatabase, install, installFakeTwilio, installFakeWhatsApp, writeCredentials, copyRealCredentials, readPrepared, applySmsEnv, applyWhatsAppEnv, REAL, RUNTIME, PREPARED, SERVER };
