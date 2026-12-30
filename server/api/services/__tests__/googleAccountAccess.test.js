const express = require("express");
const fs = require("fs");
const request = require("supertest");

let mockUser;
jest.mock("../../middleware/check-auth", () => (req, res, next) => { req.userData = mockUser; next(); });
jest.mock("../../models/DRDB", () => ({
  schedule: { findOne: jest.fn(async () => ({ calendarEventId: "event" })), update: jest.fn(async () => [1]) },
}));
jest.mock("../googleCalendarService", () => ({
  createEvent: jest.fn(async () => ({ ok: true })), updateEvent: jest.fn(async () => ({ ok: true })), deleteEvent: jest.fn(async () => {}),
}));
jest.mock("../timezoneService", () => ({ getEffectiveTimezone: async () => "America/Toronto" }));

const calendar = require("../googleCalendarService");
const app = express();
app.use(express.json());
app.use("/cal", require("../../routes/calendar"));

const read = fs.readFileSync;
let tokens;
beforeEach(() => {
  jest.clearAllMocks();
  tokens = [];
  jest.spyOn(fs, "readFileSync").mockImplementation((file, ...rest) => {
    if (!String(file).startsWith("api/google/")) return read(file, ...rest);
    if (file.endsWith("token.json")) { tokens.push(file); return "{}"; }
    return JSON.stringify({ web: { client_id: "id", client_secret: "secret", redirect_uris: ["http://localhost"] } });
  });
});
afterEach(() => jest.restoreAllMocks());

const calls = {
  create: lab => request(app).post("/cal").send({ lab, event: {} }),
  update: lab => request(app).patch("/cal").send({ lab, event: {} }),
  delete: lab => request(app).delete("/cal").query({ lab, FK_Schedule: 5 }),
};

describe.each(Object.keys(calls))("%s a calendar event", action => {
  test.each(["RA", "GradStudent", "Lab manager", "PI"])("%s can use only their own lab's account", async role => {
    mockUser = { id: 1, role, lab: 1 };
    await calls[action](1).expect(200);
    expect(tokens).toEqual(["api/google/labs/lab1/token.json"]);
    tokens.length = 0;
    for (const lab of [2, "2", "1/../lab2", ""]) await calls[action](lab).expect(403);
    expect(tokens).toEqual([]);
    expect(calendar[action + "Event"]).toHaveBeenCalledTimes(1);
  });
  test("an Admin can use any lab's account", async () => {
    mockUser = { id: 1, role: "Admin", lab: 1 };
    await calls[action](2).expect(200);
    expect(tokens).toEqual(["api/google/labs/lab2/token.json"]);
  });
});

test("a second lab in the URL and a user without a lab are rejected", async () => {
  mockUser = { id: 1, role: "RA", lab: 1 };
  await request(app).post("/cal?lab=2").send({ lab: 1, event: {} }).expect(403);
  mockUser = { id: 1, role: "RA", lab: null };
  await calls.create(0).expect(403);
  await calls.create(null).expect(403);
  expect(tokens).toEqual([]);
});
