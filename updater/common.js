"use strict";

const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { spawn } = require("child_process");

const FINAL_PHASES = ["succeeded", "rolled_back", "failed"];
const REQUEST_TTL_MS = 10 * 60 * 1000;
const DEFAULT_FETCH_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 60 * 1000;
const HEALTH_TIMEOUT_MS = 10 * 60 * 1000;
const HEALTH_INTERVAL_MS = 5000;

class RefusalError extends Error {
  constructor(message) {
    super(message);
    this.name = "RefusalError";
    this.beforeChange = true;
  }
}

function refusal(message) {
  return new RefusalError(message);
}

function parseVersion(tag) {
  if (typeof tag !== "string") return null;
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function parseBareVersion(version) {
  if (typeof version !== "string") return null;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareParsed(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

function compareVersions(a, b) {
  const pa = parseVersion(a) || parseBareVersion(a);
  const pb = parseVersion(b) || parseBareVersion(b);
  if (!pa || !pb) return null;
  return compareParsed(pa, pb);
}

function isFinalPhase(phase) {
  return FINAL_PHASES.includes(phase);
}

// For the server log only: why a step failed. Never put this in a status message.
function logFailure(step, error) {
  const detail = String((error && error.stderr) || "").trim().slice(-2000);
  console.error(`[updater] ${step}: ${(error && error.message) || error}${detail ? `\n${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function commandTimeoutFor(command, args = []) {
  if (command === "docker" && args.includes("pull")) return 30 * 60 * 1000;
  if (command === "npm" && args.includes("ci")) return 30 * 60 * 1000;
  if (command === "git" && args.includes("fetch")) return 5 * 60 * 1000;
  if (command === "docker" && args.includes("compose") && args.includes("up")) return 5 * 60 * 1000;
  return COMMAND_TIMEOUT_MS;
}

function runCommand(command, args, options = {}) {
  const { env, cwd, stdio } = options;
  const timeoutMs = options.timeoutMs ?? commandTimeoutFor(command, args);
  return new Promise((resolve, reject) => {
    let timer = null;
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      stdio: stdio || ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    if (child.stdout) child.stdout.on("data", (c) => { stdout += c.toString(); });
    if (child.stderr) child.stderr.on("data", (c) => { stderr += c.toString(); });
    if (timeoutMs) {
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        const err = new Error(`${command} timed out`);
        err.stdout = stdout;
        err.stderr = stderr;
        err.timedOut = true;
        reject(err);
      }, timeoutMs);
    }
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      error.stdout = stdout;
      error.stderr = stderr;
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) return resolve({ stdout, stderr, code });
      const error = new Error(`${command} failed (${code})`);
      error.stdout = stdout;
      error.stderr = stderr;
      error.code = code;
      reject(error);
    });
  });
}

function minimalEnv(extra = {}) {
  const env = { PATH: process.env.PATH || "", HOME: process.env.HOME || "" };
  if (process.env.DOCKER_HOST) env.DOCKER_HOST = process.env.DOCKER_HOST;
  return { ...env, ...extra };
}

// Timer covers reading the body: cleared only after json() settles.
async function fetchJsonWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULT_FETCH_TIMEOUT_MS);
  try {
    const response = await (options.fetchImpl || globalThis.fetch)(url, {
      method: "GET",
      headers: { "User-Agent": "DRDB", ...(options.headers || {}) },
      signal: controller.signal,
    });
    if (!response || !response.ok) {
      const error = new Error("request failed");
      error.httpStatus = response ? response.status : 0;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function downloadFile(url, destination, options = {}) {
  const timeoutMs = options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { "User-Agent": "DRDB" },
      signal: controller.signal,
    });
    if (!response || !response.ok) {
      const error = new Error("download failed");
      error.httpStatus = response ? response.status : 0;
      throw error;
    }
    const hash = crypto.createHash("sha256");
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    const output = fs.createWriteStream(destination, { mode: 0o600 });
    try {
      if (response.body && typeof response.body.getReader === "function") {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          hash.update(chunk);
          await new Promise((resolve, reject) => {
            output.write(chunk, (err) => (err ? reject(err) : resolve()));
          });
        }
      } else if (typeof response.arrayBuffer === "function") {
        const buffer = Buffer.from(await response.arrayBuffer());
        hash.update(buffer);
        await new Promise((resolve, reject) => {
          output.end(buffer, (err) => (err ? reject(err) : resolve()));
        });
        await new Promise((resolve) => output.on("close", resolve));
        return hash.digest("hex");
      } else {
        throw new Error("download response has no body");
      }
    } catch (error) {
      output.destroy();
      throw error;
    }
    await new Promise((resolve, reject) => output.end((err) => (err ? reject(err) : resolve())));
    await new Promise((resolve) => output.on("close", resolve));
    return hash.digest("hex");
  } finally {
    clearTimeout(timer);
  }
}

function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return hash.digest("hex");
}

function sha256Normalized(data) {
  const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
  return sha256Buffer(Buffer.from(text.replace(/\r\n/g, "\n"), "utf8"));
}

function readJsonFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function atomicWriteJson(file, data, mode = 0o600) {
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  await fsp.writeFile(temp, JSON.stringify(data, null, 2), { mode });
  await fsp.rename(temp, file);
}

async function writeStatus(stateDir, { id, phase, fromVersion, toVersion, message }) {
  const status = {
    id: id || null,
    phase,
    fromVersion: fromVersion || null,
    toVersion: toVersion || null,
    message: message || "",
    updatedAt: new Date().toISOString(),
  };
  await atomicWriteJson(path.join(stateDir, "status.json"), status);
  return status;
}

async function writeHeartbeat(stateDir, mode) {
  await atomicWriteJson(path.join(stateDir, "heartbeat.json"), {
    at: new Date().toISOString(),
    mode,
  });
}

async function writeFileInPlace(file, data) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const handle = await fsp.open(file, "r+");
  try {
    await handle.write(buffer, 0, buffer.length, 0);
    await handle.truncate(buffer.length);
  } finally {
    await handle.close();
  }
}

async function waitForHealth(options) {
  const {
    getVersion,
    expectedVersion,
    timeoutMs = HEALTH_TIMEOUT_MS,
    intervalMs = HEALTH_INTERVAL_MS,
    crashLoopCheck,
  } = options;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const version = await getVersion();
      if (version === expectedVersion) return true;
    } catch {
      // Unhealthy attempt; fall through to polling.
    }
    if (crashLoopCheck) {
      let looping = false;
      try { looping = await crashLoopCheck(); } catch { looping = false; }
      if (looping) {
        const error = new Error("process is crash-looping");
        error.crashLooping = true;
        throw error;
      }
    }
    if (Date.now() >= deadline) {
      const error = new Error("health check timed out");
      error.healthTimeout = true;
      throw error;
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  }
}

function parseNodeVersion(version) {
  const parsed = parsePartialVersion(version);
  return parsed ? parsed.parts : null;
}

function parsePartialVersion(version) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(version || ""));
  if (!m || !m[1]) return null;
  const parts = [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
  const count = m[3] ? 3 : m[2] ? 2 : 1;
  return { parts, count };
}

function satisfiesNodeRange(range, version) {
  const current = parseNodeVersion(version);
  if (!current || typeof range !== "string" || !range.trim()) return false;
  const spec = range.trim();
  if (spec === "*" || spec === "latest") return true;
  const parts = spec.split(/[\s,]+/).filter(Boolean);
  return parts.every((part) => satisfiesComparator(part, current));
}

function satisfiesComparator(part, current) {
  let op = "";
  let rest = part;
  for (const prefix of [">=", "<=", ">", "<", "=", "^", "~"]) {
    if (part.startsWith(prefix)) { op = prefix; rest = part.slice(prefix.length); break; }
  }
  const parsedTarget = parsePartialVersion(rest);
  if (!parsedTarget) return false;
  const target = parsedTarget.parts;
  const cmp = compareParsed(current, target);
  switch (op) {
    case "": case "=": return cmp === 0;
    case ">": return cmp > 0;
    case ">=": return cmp >= 0;
    case "<": return cmp < 0;
    case "<=": return cmp <= 0;
    case "^":
      if (target[0] > 0) return cmp >= 0 && current[0] === target[0];
      if (target[1] > 0) return cmp >= 0 && current[0] === 0 && current[1] === target[1];
      return cmp === 0;
    case "~":
      return cmp >= 0 && current[0] === target[0] &&
        (parsedTarget.count === 1 || current[1] === target[1]);
    default: return false;
  }
}

function isValidRequest(request) {
  return Boolean(request && typeof request.id === "string" && request.id &&
    parseBareVersion(request.version) && typeof request.requestedAt === "string" &&
    !Number.isNaN(Date.parse(request.requestedAt)));
}

function isExpiredRequest(request) {
  return Date.now() - Date.parse(request.requestedAt) > REQUEST_TTL_MS;
}

module.exports = {
  FINAL_PHASES,
  REQUEST_TTL_MS,
  DEFAULT_FETCH_TIMEOUT_MS,
  DOWNLOAD_TIMEOUT_MS,
  COMMAND_TIMEOUT_MS,
  commandTimeoutFor,
  HEALTH_TIMEOUT_MS,
  HEALTH_INTERVAL_MS,
  RefusalError,
  refusal,
  parseVersion,
  parseBareVersion,
  compareVersions,
  isFinalPhase,
  logFailure,
  sleep,
  runCommand,
  minimalEnv,
  fetchJsonWithTimeout,
  downloadFile,
  sha256Buffer,
  sha256File,
  sha256Normalized,
  readJsonFile,
  atomicWriteJson,
  writeStatus,
  writeHeartbeat,
  writeFileInPlace,
  waitForHealth,
  parseNodeVersion,
  satisfiesNodeRange,
  isValidRequest,
  isExpiredRequest,
};
