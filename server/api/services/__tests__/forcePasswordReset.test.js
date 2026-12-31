const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const express = require("express");
const request = require("supertest");

let mockRows, mockFail;
jest.mock("../../models/DRDB", () => ({
  personnel: {
    findByPk: async id => ({ ...mockRows[id] }),
    findOne: async ({ where }) => Object.values(mockRows).find(p => p.Email === where.Email && !p.Retired && p.Active),
    update: jest.fn(async (changes, { where, transaction }) => {
      const rows = Object.values(transaction || mockRows);
      const matched = rows.filter(row => Object.entries(where).every(([key, expected]) =>
        typeof expected === "object" ? row[key] !== expected[require("sequelize").Op.ne] : row[key] == expected));
      if (mockFail && typeof where.id === "object") throw Error("Simulated write failure");
      matched.forEach(row => Object.assign(row, changes));
      return [matched.length];
    }),
  },
  sequelize: { transaction: jest.fn(async work => {
    const copy = structuredClone(mockRows);
    const result = await work(copy);
    mockRows = copy;
    return result;
  }) },
}));
jest.mock("../trainingService", () => ({ resolveAccess: async () => {} }));
jest.mock("../timezoneService", () => ({ getEffectiveTimezone: async () => "America/Toronto" }));
jest.mock("../../controllers/log", () => ({ createLog: jest.fn() }));
jest.mock("../../utils/emailUtil", () => ({ sendAdminEmail: jest.fn() }));

const sessions = require("../sessionToken");
const { sendAdminEmail } = require("../../utils/emailUtil");
const log = require("../../controllers/log");
const app = express();
app.use(express.json());
app.use("/user", require("../../routes/user"));
const input = { currentPassword: "existing admin password", newPassword: "Eight!42", confirmation: "RESET ALL" };
const post = (route, token) => request(app).post("/user/" + route).set("Authorization", "Bearer " + token);
const force = (id = 1, overrides = {}) => post("forcePasswordReset", sessions.issue(mockRows[id])).send({ ...input, ...overrides });
const signIn = (id, Password) => request(app).post("/user/login").send({ Email: mockRows[id].Email, Password });

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(process, "env", { ...process.env, JWT_KEY: crypto.randomBytes(32).toString("hex") });
  mockFail = false;
  mockRows = {};
  for (const [id, Role] of [[1, "Admin"], [2, "RA"], [3, "Admin"], [4, "Staff"], [5, "PI"], [6, "Lab manager"]]) {
    mockRows[id] = { id, Role, Name: "Test", Email: id + "@example.org", FK_Lab: id,
      Password: bcrypt.hashSync(input.currentPassword, 4), Active: id === 4 ? 0 : 1, Retired: id === 5 ? 1 : 0, temporaryPassword: 0 };
  }
});
afterEach(() => jest.restoreAllMocks());

test("requires live Admin access, fresh authentication and explicit confirmation", async () => {
  const original = structuredClone(mockRows);
  await request(app).post("/user/forcePasswordReset").send(input).expect(401);
  for (const id of [2, 6]) await force(id).expect(403);
  await force(1, { currentPassword: "incorrect" }).expect(403);
  await force(1, { confirmation: "reset" }).expect(400);
  await force(1, { newPassword: input.currentPassword }).expect(400);
  await force(1, { newPassword: "1234567" }).expect(400);
  expect(mockRows).toEqual(original);
});

test("failure on the second update rolls back the initiating Admin's password too", async () => {
  const original = structuredClone(mockRows);
  mockFail = true;
  await force().expect(409);
  expect(mockRows).toEqual(original);
  expect(sendAdminEmail).not.toHaveBeenCalled();
});

test("revokes passwords, outstanding recovery codes and tokens across labs while preserving recovery", async () => {
  const original = structuredClone(mockRows);
  const codes = [1, 2, 3].map(id => sessions.issue(mockRows[id]));
  const reset = () => request(app).post("/user/resetPassword").send({ Email: mockRows[2].Email });
  const old = sessions.resetPassword(mockRows[2]);
  await reset().expect(200);
  sendAdminEmail.mockClear();
  await force().expect(200, { affected: 5 });
  expect(sendAdminEmail).not.toHaveBeenCalled();
  expect(JSON.stringify(log.createLog.mock.calls)).not.toContain(input.newPassword);
  expect(log.createLog).toHaveBeenCalledWith("System settings", expect.anything(), expect.stringContaining("5 accounts"));
  expect(mockRows[5]).toEqual(original[5]);
  expect(mockRows[4].Active).toBe(0);
  expect(mockRows[4].Password).not.toBe(original[4].Password);
  for (const token of codes) await post("checklogin", token).expect(401);
  for (const id of [1, 2, 3]) await signIn(id, input.currentPassword).expect(401);
  await signIn(1, input.newPassword).expect(200);
  await signIn(2, old).expect(401);
  await reset().expect(200);
  const email = sendAdminEmail.mock.calls[0][0];
  expect(email.htmlBody).toContain("previous password no longer works");
  const password = />([\w-]{22})</.exec(email.htmlBody)[1];
  const { body } = await signIn(2, password).expect(200);
  expect(body.temporaryPassword).toBe(1);
  await post("renew", body.token).expect(403);
  await post("changePassword", body.token).send({ Email: mockRows[2].Email, Password: password, newPassword: "new individual password" }).expect(200);
  await signIn(2, "new individual password").expect(200);
});
