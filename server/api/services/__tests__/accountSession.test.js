const crypto = require("crypto");
const express = require("express");
const request = require("supertest");

const mockRows = {};
const mockCopy = id => mockRows[id] && { ...mockRows[id], toJSON() { const { Password, ...rest } = mockRows[id]; return rest; } };
jest.mock("../../models/DRDB", () => ({
  personnel: {
    findByPk: jest.fn(async id => mockCopy(id)),
    findOne: jest.fn(async ({ where }) => mockCopy(where.id)),
    update: jest.fn(async (values, { where }) => { Object.assign(mockRows[where.id], values); return [1]; }),
  },
  systemSetting: { findOne: jest.fn() },
  personnelHistory: { findOne: jest.fn(async () => null) },
  sequelize: { transaction: work => work({}) },
}));
jest.mock("../trainingService", () => ({ resolveAccess: jest.fn(async () => {}) }));
jest.mock("../../controllers/log", () => ({ createLog: jest.fn(async () => {}) }));

const db = require("../../models/DRDB");
const sessions = require("../sessionToken");
const app = express();
app.use(express.json());
app.use("/user", require("../../routes/user"));
app.use("/personnel", require("../../routes/personnel"));
app.get("/check", require("../../middleware/check-auth"), (_, res) => res.sendStatus(204));
app.use((error, req, res, next) => res.status(500).json({ message: error.message }));

const check = token => request(app).get("/check").set("Authorization", "Bearer " + token);
const save = (token, body) => request(app).post("/personnel").set("Authorization", "Bearer " + token).send(body);

beforeEach(() => {
  jest.replaceProperty(process, "env", { ...process.env, JWT_KEY: crypto.randomBytes(32).toString("hex") });
  const person = { FK_Lab: 1, Active: 1, Retired: 0, Password: "fixture" };
  mockRows[1] = { ...person, id: 1, Email: "admin@example.com", Role: "Admin" };
  mockRows[2] = { ...person, id: 2, Email: "ra@example.com", Role: "RA" };
});
afterEach(() => jest.restoreAllMocks());

test("a database failure while checking the session returns an error response", async () => {
  const token = sessions.issue(mockRows[1]);
  db.personnel.findByPk.mockRejectedValueOnce(new Error("connection timeout"));
  await check(token).expect(500, { message: "connection timeout" });
  await check(token).expect(204);
});

test("changing your own email returns a working replacement session", async () => {
  const token = sessions.issue(mockRows[1]);
  const { body } = await save(token, { id: 1, Email: "real@example.com" }).expect(200);
  expect(body).toMatchObject({ Email: "real@example.com", token: expect.any(String) });
  expect(body).not.toHaveProperty("Password");
  await check(token).expect(401);
  await check(body.token).expect(204);
});

test("no session is issued for other accounts or unchanged emails", async () => {
  const token = sessions.issue(mockRows[1]);
  const other = await save(token, { id: 2, Email: "new@example.com" }).expect(200);
  expect(other.body).not.toHaveProperty("token");
  const same = await save(token, { id: 1, Name: "Renamed" }).expect(200);
  expect(same.body).not.toHaveProperty("token");
});

describe("session renewal", () => {
  const renew = token => request(app).post("/user/renew").set("Authorization", "Bearer " + token);
  const at = minutes => jest.spyOn(Date, "now").mockReturnValue(start + minutes * 60000);
  const start = Date.now();

  test("renewing keeps an active session past the original expiry", async () => {
    at(0);
    const first = sessions.issue(mockRows[1]);
    at(14);
    const { body } = await renew(first).expect("Cache-Control", "no-store").expect(200);
    at(16);
    await check(first).expect(401);
    await check(body.token).expect(204);
  });

  test("ordinary requests do not extend an idle session, and expired sessions cannot renew", async () => {
    at(0);
    const token = sessions.issue(mockRows[1]);
    at(14);
    await check(token).expect(204);
    at(16);
    await check(token).expect(401);
    await renew(token).expect(401);
  });

  test("a renewed session still ends with a password change or deactivation", async () => {
    at(0);
    const { body } = await renew(sessions.issue(mockRows[1])).expect(200);
    mockRows[1].Active = 0;
    await check(body.token).expect(401);
    await renew(body.token).expect(401);
    Object.assign(mockRows[1], { Active: 1, Password: "changed" });
    await check(body.token).expect(401);
  });
});

test("a short policy applies on activity renewal and rejects expired sessions", async () => {
  const start = Date.now();
  const clock = jest.spyOn(Date, "now").mockReturnValue(start);
  db.systemSetting.findOne.mockResolvedValueOnce({ SettingValue: "5" });
  const first = sessions.issue(mockRows[1]);
  const { body } = await request(app).post("/user/renew").set("Authorization", "Bearer " + first).expect(200);
  const claims = sessions.verify(body.token);
  expect(claims.exp - claims.iat).toBe(300);
  clock.mockReturnValue(start + 300000);
  await check(body.token).expect(401);
});

test("passive renewals rotate short tokens but cannot prolong a 30-minute idle deadline", async () => {
  const start = Date.now();
  const clock = jest.spyOn(Date, "now").mockReturnValue(start);
  const first = sessions.issue(mockRows[1], 30);
  const claims = sessions.verify(first);
  expect(claims.exp - claims.iat).toBe(900);
  const rotate = token => request(app).post("/user/renew").set("Authorization", "Bearer " + token).send({ passive: true });
  clock.mockReturnValue(start + 720000);
  const second = (await rotate(first).expect(200)).body.token;
  clock.mockReturnValue(start + 1440000);
  const third = (await rotate(second).expect(200)).body.token;
  expect(sessions.verify(third).exp).toBe(claims.idleUntil);
  clock.mockReturnValue(start + 1800000);
  await rotate(third).expect(401);
});
