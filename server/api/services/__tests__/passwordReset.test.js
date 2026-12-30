const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const express = require("express");
const request = require("supertest");

let mockPerson;
const mockMatches = where => Object.entries(where).every(([key, value]) => mockPerson[key] == value);
jest.mock("../../models/DRDB", () => ({
  personnel: {
    findOne: jest.fn(async ({ where }) => mockMatches(where) ? { ...mockPerson } : null),
    findByPk: jest.fn(async () => ({ ...mockPerson })),
    update: jest.fn(async (values, { where }) => mockMatches(where) ? (Object.assign(mockPerson, values), [1]) : [0]),
  },
}));
jest.mock("../../utils/emailUtil", () => ({ sendAdminEmail: jest.fn(async () => {}) }));
jest.mock("../timezoneService", () => ({ getEffectiveTimezone: async () => "America/Toronto" }));
jest.mock("../trainingService", () => ({ resolveAccess: jest.fn(async () => { throw new Error("training is open"); }) }));
jest.mock("../../controllers/log", () => ({ createLog: jest.fn(async () => {}) }));

const { sendAdminEmail } = require("../../utils/emailUtil");
const sessions = require("../sessionToken");
const app = express();
app.use(express.json());
app.use("/user", require("../../routes/user"));

const Email = "ra@example.com";
const reset = () => request(app).post("/user/resetPassword").send({ Email });
const login = Password => request(app).post("/user/login").send({ Email, Password });
const emailed = () => />([\w-]{22})</.exec(sendAdminEmail.mock.calls.at(-1)[0].htmlBody)[1];
const later = minutes => jest.spyOn(Date, "now").mockReturnValue(now + minutes * 60000);

// A new account each time, because the email limit is per account.
let id = 0, now;
beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(process, "env", { ...process.env, JWT_KEY: crypto.randomBytes(32).toString("hex") });
  now = Math.floor(Date.now() / 3600000) * 3600000;
  later(0);
  mockPerson = { id: ++id, Name: "Alex", Email, Active: 1, Retired: 0, Role: "RA", FK_Lab: 1, temporaryPassword: 0, Password: bcrypt.hashSync("current", 4) };
});
afterEach(() => jest.restoreAllMocks());

test("asking for a reset changes nothing for the account's owner", async () => {
  const before = { ...mockPerson };
  const token = sessions.issue(mockPerson);
  await reset().expect(200);
  expect(mockPerson).toEqual(before);
  await request(app).post("/user/checklogin").set("Authorization", "Bearer " + token).expect(200);
  const { body } = await login("current").expect(200);
  expect(body.temporaryPassword).toBe(0);
});

test("the emailed password works once used, replaces the old one and must be changed", async () => {
  const oldToken = sessions.issue(mockPerson);
  await reset().expect(200);
  const password = emailed();
  const { body } = await login(password).expect(200);
  expect(body.temporaryPassword).toBe(1);
  await login("current").expect(401);
  await request(app).post("/user/checklogin").set("Authorization", "Bearer " + oldToken).expect(401);
  await request(app).post("/user/changePassword").set("Authorization", "Bearer " + body.token)
    .send({ Email, Password: password, newPassword: "chosen" }).expect(200);
  await login(password).expect(401);
  expect((await login("chosen").expect(200)).body.temporaryPassword).toBe(false);
});

test("the emailed password lasts at least an hour and then expires", async () => {
  later(59);
  await reset().expect(200);
  const password = emailed();
  later(120);
  await login(password).expect(401);
  later(119);
  await login(password).expect(200);
});

test("a changed password, a changed email and a retired account end the emailed password", async () => {
  await reset().expect(200);
  const password = emailed(), original = { ...mockPerson };
  mockPerson.Password = bcrypt.hashSync("newer", 4);
  await login(password).expect(401);
  mockPerson = { ...original, Email: "new@example.com" };
  await request(app).post("/user/login").send({ Email: "new@example.com", Password: password }).expect(401);
  mockPerson = { ...original, Retired: 1 };
  await login(password).expect(401);
  await reset().expect(401);
});

test("emails are limited, repeats match, and a failed email can be retried", async () => {
  sendAdminEmail.mockRejectedValueOnce(new Error("Gmail unavailable"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  await reset().expect(503);
  await reset().expect(200);
  const first = emailed();
  for (let i = 0; i < 5; i++) await reset().expect(200);
  expect(sendAdminEmail).toHaveBeenCalledTimes(2);
  later(5);
  await reset().expect(200);
  expect(sendAdminEmail).toHaveBeenCalledTimes(3);
  expect(emailed()).toBe(first);
});
