"use strict";

const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function sha256Normalized(data) {
  const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
  return sha256(Buffer.from(text.replace(/\r\n/g, "\n"), "utf8"));
}

async function makeTemp(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "drdb-updater-test-"));
  t.after(async () => { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); });
  return dir;
}

async function writeFile(file, content, mode) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content, mode ? { mode } : undefined);
}

async function writeExecutable(file, content) {
  await writeFile(file, content, 0o755);
  await fsp.chmod(file, 0o755);
}

function git(cwd, ...args) {
  return execFileAsync("git", ["-C", cwd, ...args]);
}

function tar(cwd, ...args) {
  return execFileAsync("tar", args, { cwd });
}

function makeFetchImpl({ version, manifest, downloads = {}, healthVersion = null, release = null }) {
  return async (url) => {
    const u = String(url);
    if (u.includes("/api/systemUpdate/version")) {
      return {
        ok: true, status: 200,
        json: async () => ({ version: typeof healthVersion === "function" ? healthVersion() : healthVersion }),
        arrayBuffer: async () => Buffer.from(JSON.stringify({ version: healthVersion })),
      };
    }
    if (u.includes("/releases/latest")) {
      return {
        ok: true, status: 200,
        json: async () => release || { tag_name: `v${version}`, body: "notes", html_url: "https://example.invalid" },
        arrayBuffer: async () => Buffer.alloc(0),
      };
    }
    if (u.includes("drdb-update.json")) {
      return {
        ok: true, status: 200,
        json: async () => manifest,
        arrayBuffer: async () => Buffer.alloc(0),
      };
    }
    if (u.includes("/releases/download/")) {
      const name = decodeURIComponent(u.split("/").pop());
      const entry = downloads[name];
      if (!entry) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => Buffer.alloc(0) };
      const bytes = Buffer.isBuffer(entry) ? entry : Buffer.from(entry);
      return {
        ok: true, status: 200,
        json: async () => { throw new Error("not json"); },
        arrayBuffer: async () => bytes,
      };
    }
    throw new Error(`Unexpected URL ${u}`);
  };
}

module.exports = {
  sha256,
  sha256Normalized,
  makeTemp,
  writeFile,
  writeExecutable,
  git,
  tar,
  makeFetchImpl,
};
