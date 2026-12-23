// Private server-side database overrides. Snapshot the deployment baseline
// before applying any changes. Overrides are applied to process.env at
// startup, before config/general.js creates the Sequelize connection, so a
// saved change takes effect on the next restart — never mid-session.
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { Sequelize } = require("sequelize");

const text = (label, fallback) => ({ label, type: "text", fallback });
const fields = {
  DB_HOST: text("Database host", "localhost"),
  DB_PORT: { type: "number", label: "Database port", min: 1, max: 65535, fallback: 3306 },
  DB_NAME: text("Database name", "DRDB"),
  DB_USER: text("Database user", "drdb"),
  DB_PASS: { type: "secret", label: "Database password", fallback: "" },
  DB_DIALECT: { type: "dialect", label: "Dialect", fallback: "mariadb" },
};
const dialects = ["mariadb", "mysql"];

function createSettings(file, env, Connection = Sequelize) {
  const base = {};
  for (const [key, spec] of Object.entries(fields)) {
    const raw = env[key] || spec.fallback;
    base[key] = spec.type === "number" ? Number(raw) : raw;
  }
  let overrides = {};
  function validate(values) {
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new TypeError("Invalid settings");
    for (const [key, value] of Object.entries(values)) {
      if (!Object.hasOwn(fields, key)) throw new TypeError("Unknown setting");
      const spec = fields[key];
      const fail = () => { throw new TypeError("Invalid value for " + key); };
      if (spec.type === "number") {
        if (!Number.isInteger(value) || value < spec.min || value > spec.max) fail();
      } else if (spec.type === "dialect") {
        if (!dialects.includes(value)) fail();
      } else {
        if (typeof value !== "string" || value.length > 256 || /[\x00-\x1f]/.test(value) || (spec.type !== "secret" && value.trim() !== value)) fail();
        if (spec.type === "text" && !value) fail();
        if (key === "DB_NAME" && !/^[A-Za-z0-9_-]+$/.test(value)) fail();
      }
    }
  }
  // Only startup can change the environment used by Sequelize and migration tools.
  if (fs.existsSync(file)) {
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(file, "utf8"));
      validate(saved);
    } catch {
      throw new Error("Cannot load db-settings.json. Check the private file or follow the database recovery instructions.");
    }
    overrides = saved;
    for (const [key, value] of Object.entries(saved)) env[key] = String(value);
  }
  const active = { ...base, ...overrides };
  let revision = randomUUID();
  const keys = Object.keys(fields);
  const display = (key, value) => fields[key].type === "secret" ? Boolean(value) : value;

  function read() {
    const saved = { ...base, ...overrides };
    return {
      revision,
      pending: keys.some(key => saved[key] !== active[key]),
      fields: keys.map(key => ({
        key, ...fields[key], overridden: Object.hasOwn(overrides, key),
        baseline: display(key, base[key]), active: display(key, active[key]), value: display(key, saved[key]),
        changed: active[key] !== saved[key],
      })),
    };
  }

  function proposal({ changes, reset, revision: expected }) {
    if (expected !== revision) throw new TypeError("Settings changed. Reload before continuing.");
    if (typeof reset !== "boolean") throw new TypeError("Specify whether to restore defaults.");
    validate(changes);
    const current = { ...base, ...overrides };
    // Missing means keep. An explicit empty string clears the password.
    const config = reset === true ? { ...base } : { ...current, ...changes };
    const serverChanged = ["DB_HOST", "DB_PORT"].some(key => config[key] !== current[key]);
    if (serverChanged && !reset && current.DB_PASS && !Object.hasOwn(changes, "DB_PASS")) {
      throw new TypeError("Enter the password for the new host or port, or explicitly clear it.");
    }
    return { config, destinationChanged: serverChanged || config.DB_NAME !== current.DB_NAME };
  }

  async function probe(config) {
    const connection = new Connection(config.DB_NAME, config.DB_USER, config.DB_PASS, {
      host: config.DB_HOST, port: config.DB_PORT, dialect: config.DB_DIALECT,
      logging: false, pool: { max: 1, min: 0, acquire: 10000, idle: 1000 },
      dialectOptions: { connectTimeout: 10000 },
    });
    try {
      await connection.authenticate();
    } catch {
      throw new TypeError("Connection failed. Check the database, host, port and credentials.");
    } finally {
      await connection.close().catch(() => {});
    }
  }

  async function testConnection(input) {
    await probe(proposal(input).config);
  }

  async function save(input) {
    const { config, destinationChanged } = proposal(input);
    if (destinationChanged && input.confirmDestination !== true) throw new TypeError("Confirm the database destination first.");
    // Retest server-side, including resets. Never rely on a client-side test flag.
    await probe(config);
    if (input.revision !== revision) throw new TypeError("Settings changed. Reload before continuing.");
    const next = Object.fromEntries(keys.filter(key => config[key] !== base[key]).map(key => [key, config[key]]));
    // Keep a changed server paired with its tested credentials, even if the
    // original environment password was identical or empty and later changes.
    if (next.DB_HOST || next.DB_PORT) next.DB_PASS = config.DB_PASS;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + "." + randomUUID();
    try {
      fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    overrides = next;
    revision = randomUUID();
    return read();
  }
  return { read, save, testConnection };
}

let settings;
let demo = false;
function disableForDemo() { demo = true; }
function initialize(root = path.resolve(__dirname, "../..")) {
  if (demo) throw new Error("Database settings are disabled in demos.");
  if (!settings) settings = createSettings(path.join(root, "data", "db-settings.json"), process.env);
  return settings;
}
module.exports = { initialize, createSettings, disableForDemo, isDemo: () => demo };
