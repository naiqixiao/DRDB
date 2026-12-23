// Private server-side overrides. Snapshot the deployment baseline before applying any changes.
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const providers = ["local", "ollama", "groq"];
const toggle = (label, fallback = false) => ({ label, type: "boolean", fallback });
const provider = (label, fallback = "") => ({ label, type: "provider", fallback });
const text = (label, fallback) => ({ label, type: "text", fallback });
const days = (label, fallback) => ({ label, type: "number", min: 1, max: 365, fallback });
const secret = { type: "secret", label: "API key", fallback: "" };
const fields = {
  AI_PROVIDER: provider("Default provider", "local"),
  AI_TIMEOUT_MS: { type: "number", label: "Request timeout (ms)", min: 1000, max: 120000, fallback: 15000 },
  EMAIL_OPENINGS_ENABLED: toggle("Allow personal reminder openings across labs", true),
  AI_OPENING_ENABLED: toggle("Generate seasonal wording with AI"),
  AI_OPENING_PROVIDER: provider("Opening provider"),
  AI_OPENING_SEASONAL_DAYS: days("Days between seasonal greetings", 30),
  AI_OPENING_THANKS_DAYS: days("Days between repeat participation thanks", 90),
  AI_EMAIL_ENABLED: toggle("Email drafting, polishing and reply guidance"),
  AI_EMAIL_PROVIDER: provider("Email provider"),
  AI_EMAIL_ALLOW_REAL_DATA: toggle("Allow real family data for email assistance"),
  AI_FAMILY_SUMMARY_ENABLED: toggle("Family participation summaries"),
  AI_FAMILY_SUMMARY_PROVIDER: provider("Summary provider"),
  AI_FAMILY_SUMMARY_ALLOW_REAL_DATA: toggle("Allow real family data for summaries"),
  LOCAL_LLM_BASE_URL: { type: "url", label: "OpenAI-compatible base URL", fallback: "http://130.113.218.247:8080/v1" },
  LOCAL_LLM_MODEL: text("Local model", "qwen3.8-flash-next"),
  LOCAL_LLM_API_KEY: secret,
  LOCAL_LLM_JSON_MODE: toggle("Request JSON mode"),
  LOCAL_LLM_ENABLE_THINKING: toggle("Enable model thinking"),
  OLLAMA_URL: { type: "url", label: "Chat endpoint", fallback: "http://127.0.0.1:11434/api/chat" },
  OLLAMA_MODEL: text("Ollama model", "gemma3"),
  GROQ_MODEL: text("Groq model", "openai/gpt-oss-20b"),
  GROQ_API_KEY: secret,
};

function createSettings(file, env) {
  const base = {};
  for (const [key, spec] of Object.entries(fields)) {
    const raw = env[key] || (key === "AI_TIMEOUT_MS" && env.AI_EMAIL_TIMEOUT_MS) || spec.fallback;
    base[key] = spec.type === "boolean" ? String(raw) === "true" : spec.type === "number" ? Number(raw) : raw;
  }
  let overrides = {};
  let recovery = false;
  function validate(values) {
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new TypeError("Invalid settings");
    for (const [key, value] of Object.entries(values)) {
      if (!Object.hasOwn(fields, key)) throw new TypeError("Unknown setting");
      const spec = fields[key];
      const fail = () => { throw new TypeError("Invalid value for " + key); };
      if (spec.type === "boolean") {
        if (typeof value !== "boolean") fail();
      } else if (spec.type === "number") {
        if (!Number.isInteger(value) || value < spec.min || value > spec.max) fail();
      } else {
        if (typeof value !== "string" || value.length > (spec.type === "secret" ? 4096 : 256) || /[\x00-\x1f]/.test(value) || value.trim() !== value) fail();
        if (spec.type === "provider" && !providers.includes(value) && (value || spec.fallback)) fail();
        if (spec.type === "text" && !value) fail();
        if (spec.type === "url") {
          let url;
          try { url = new URL(value); } catch { fail(); }
          // Admins may repoint an endpoint (host, port, path) from Settings; the
          // endpoint is Admin-only, and admins already control keys and real-data
          // toggles. Still forbid embedded credentials and query/fragment, which
          // could smuggle secrets into the URL itself.
          if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) fail();
        }
      }
    }
  }
  function apply(values) {
    for (const key of new Set([...Object.keys(overrides), ...Object.keys(values)])) env[key] = String(values[key] ?? base[key]);
    overrides = values;
  }
  function read() {
    return Object.entries(fields).map(([key, spec]) => {
      let value = overrides[key] ?? base[key];
      if (spec.type === "url") {
        try {
          const url = new URL(value);
          value = url.origin + url.pathname;
        } catch { value = ""; }
      }
      return { key, ...spec, recovery, overridden: Object.hasOwn(overrides, key),
        value: spec.type === "secret" ? Boolean(value) : value };
    });
  }
  function save(patch, reset = false) {
    if (recovery && !reset) throw new TypeError("Restore server defaults to clear invalid overrides.");
    validate(patch);
    const next = reset ? {} : { ...overrides, ...patch };
    for (const key of Object.keys(next)) if (next[key] === base[key]) delete next[key];
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + "." + randomUUID();
    try {
      fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    recovery = false;
    apply(next);
    return read();
  }
  if (fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      validate(saved);
      apply(saved);
    } catch {
      // Keep unrelated scheduling and email delivery available without sending requests.
      console.warn("AI settings could not be loaded. Restore defaults in Settings to resume AI.");
      recovery = true;
      apply({ AI_OPENING_ENABLED: false, AI_EMAIL_ENABLED: false, AI_FAMILY_SUMMARY_ENABLED: false });
    }
  }
  return { read, save };
}

let settings;
function initialize(root = path.resolve(__dirname, "../..")) {
  if (!settings) settings = createSettings(path.join(root, "data", "ai-settings.json"), process.env);
  return settings;
}
module.exports = { initialize, createSettings };
