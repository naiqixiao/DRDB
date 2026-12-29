const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const express = require("express");
const request = require("supertest");
jest.mock("../../models/DRDB", () => ({ personnel: { findByPk: jest.fn() } }));
jest.mock("../systemMigrationService", () => ({ createExport: jest.fn(), removeTemporaryFile: jest.fn() }));
const db = require("../../models/DRDB");
const sessions = require("../sessionToken");
const verify = require("../../middleware/verify-token");
const admin = require("../../middleware/admin");
const migration = require("../systemMigrationService");
const controller = require("../../controllers/systemMigration");
const app = express();
app.use(express.json(), verify);
app.get("/admin", admin, (_, res) => res.sendStatus(204));
app.post("/export", controller.exportMigration);
const person = { id: 42, Email: "a@example.org", Active: 1, Retired: 0, Role: "Admin", Password: "fixture" };
const randomKey = () => crypto.randomBytes(32).toString("hex");
const get = token => request(app).get("/admin").set("Authorization", "Bearer " + token);
beforeEach(() => {
  jest.replaceProperty(process, "env", { ...process.env, JWT_KEY: randomKey(), MIGRATION_KEY: randomKey(),
    MIGRATION_SUPER_ADMIN_IDS: "42", MIGRATION_ALERT_URL: "https://alerts.invalid" });
  db.personnel.findByPk.mockResolvedValue(person);
});
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

test("rejects weak configuration, legacy sessions and rotated keys", async () => {
  const token = sessions.issue(person);
  await get(token).expect(204);
  await get(jwt.sign({ id: 42 }, sessions.secret("JWT_KEY"))).expect(401);
  process.env.JWT_KEY = randomKey();
  await get(token).expect(401);
  process.env.JWT_KEY = "secret";
  expect(() => sessions.issue(person)).toThrow();
});

test.each([{ exp: undefined }, { exp: 1 }, { exp: 9999999999 }, { iss: "other" },
  { email: "other" }, { ver: "old" }, { algorithm: "HS384" }])("rejects invalid claims %j", async ({ algorithm, ...overrides }) => {
  const claims = { ...jwt.decode(sessions.issue(person)), ...overrides };
  if (claims.exp === undefined) delete claims.exp;
  await get(jwt.sign(claims, sessions.secret("JWT_KEY"), { algorithm: algorithm || "HS256" })).expect(401);
});

test.each([[null, 401], [{ Active: 0 }, 401], [{ Retired: 1 }, 401], [{ Password: "changed" }, 401],
  [{ Role: "RA" }, 403], [{ temporaryPassword: true }, 403]])("checks live membership %j", async (changes, status) => {
  db.personnel.findByPk.mockResolvedValue(changes && { ...person, ...changes });
  await get(sessions.issue(person)).expect(status);
});

test("exports require a grant, a delivered alert and a separate server key", async () => {
  const send = () => request(app).post("/export").set("Authorization", "Bearer " + sessions.issue(person))
    .send({ passphrase: "client choice" });
  const alert = jest.spyOn(global, "fetch").mockResolvedValue({ ok: false });
  const log = jest.spyOn(console, "warn").mockImplementation(() => {});
  process.env.MIGRATION_SUPER_ADMIN_IDS = "";
  await send().expect(403);
  expect(alert).not.toHaveBeenCalled();
  process.env.MIGRATION_SUPER_ADMIN_IDS = "42";
  await send().expect(503);
  expect(migration.createExport).not.toHaveBeenCalled();
  alert.mockResolvedValue({ ok: true });
  migration.createExport.mockRejectedValue(new Error("mock dump failure"));
  await send().expect(503);
  expect(migration.createExport).toHaveBeenCalledWith(process.env.MIGRATION_KEY);
  expect(JSON.stringify(log.mock.calls)).not.toContain(process.env.MIGRATION_KEY);
});

test("successful export alerts before generating, disables caching and cleans up", async () => {
  const alert = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true });
  const log = jest.spyOn(console, "warn").mockImplementation(() => {});
  migration.createExport.mockImplementation(async () => {
    expect(alert).toHaveBeenCalledTimes(1);
    return __filename;
  });
  migration.removeTemporaryFile.mockResolvedValue();
  await request(app).post("/export").set("Authorization", "Bearer " + sessions.issue(person))
    .expect("Cache-Control", "no-store").expect(200);
  expect(migration.removeTemporaryFile).toHaveBeenCalledWith(__filename);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('"outcome":"sent"'));
});
