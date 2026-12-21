const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");
jest.mock("../api/models/DRDB", () => ({
  trainingSession: { findOne: jest.fn() },
  personnel: { findByPk: jest.fn() },
  family: { count: jest.fn(), findAll: jest.fn() },
  sequelize: { transaction: jest.fn() },
  schedule: { update: jest.fn() }
}));
jest.mock("../api/controllers/log", () => ({}));
jest.mock("../api/services/familyService", () => ({ childInclude: () => ({}), scheduleInclude: () => ({}) }));
jest.mock("../api/services/scheduleService", () => ({ searchSchedulesWithPagination: jest.fn() }));
jest.mock("../api/services/reengagementService", () => ({}));
jest.mock("../api/services/timezoneService", () => ({}));
const db = require("../api/models/DRDB");
const checkAuth = require("../api/middleware/check-auth");
const schedule = require("../api/controllers/schedule");
const family = require("../api/controllers/family");
const service = require("../api/services/scheduleService");
const app = express();
app.use(express.json());
app.get("/schedule", checkAuth, schedule.search);
app.get("/family", checkAuth, family.search);
app.post("/merge", checkAuth, family.merge);
app.post("/write", checkAuth, (req, res) => res.sendStatus(204));
app.get("/other", checkAuth, (req, res) => res.sendStatus(204));
app.use((err, req, res, next) => res.status(err.status || 500).json({ message: err.message }));
const oldKey = process.env.JWT_KEY;
const member = id => ({ id, FK_Lab: 3, Active: 1 });
const session = id => ({ id, status: "active", FK_Lab: 3, expiresAt: new Date(Date.now() + 60000) });
const as = (call, id = 1) => call.set("Authorization", "Bearer " + jwt.sign({ id }, process.env.JWT_KEY));
const withSession = (call, id = 1) => as(call, id).set("X-Training-Session", String(id + 10));
beforeEach(() => {
  jest.resetAllMocks();
  process.env.JWT_KEY = "scope-test";
  db.trainingSession.findOne.mockImplementation(async ({ where }) => session(where.FK_Personnel + 10));
  db.personnel.findByPk.mockImplementation(async id => member(id));
  db.family.findAll.mockResolvedValue([]);
  db.family.count.mockResolvedValue(0);
  service.searchSchedulesWithPagination.mockResolvedValue({ schedules: [] });
});
afterAll(() => {
  if (oldKey === undefined) delete process.env.JWT_KEY;
  else process.env.JWT_KEY = oldKey;
});

test("stale production tabs, another session and conflicting mode fail before reads", async () => {
  await as(request(app).get("/family")).expect(409);
  await as(request(app).get("/family"))
    .set("X-Training-Session", "12")
    .expect(409);
  await withSession(request(app).get("/family?trainingMode=false")).expect(409);
  await as(request(app).post("/write")).expect(409);
  expect(db.family.findAll).not.toHaveBeenCalled();
});

test("active sessions cannot use unscoped endpoints even with a valid header", async () => {
  await withSession(request(app).post("/write")).expect(403);
  await withSession(request(app).get("/other")).expect(403);
  db.personnel.findByPk.mockResolvedValue({ ...member(1), FK_Lab: 7 });
  await withSession(request(app).get("/family")).expect(403);
});

test.each(["provisioning", "tearing_down", "failed", "expired"])("blocks %s sessions", async status => {
  db.trainingSession.findOne.mockResolvedValue(
    status === "expired" ? { ...session(11), expiresAt: new Date(0) } : { ...session(11), status }
  );
  await withSession(request(app).get("/family")).expect(409);
});

test.each([null, { status: "paused" }])(
  "production and legacy cannot select a session with %j",
  async row => {
    db.trainingSession.findOne.mockResolvedValue(row);
    await withSession(request(app).post("/write")).expect(409);
    await as(request(app).post("/write")).expect(204);
    await as(request(app).get("/schedule?trainingMode=true")).expect(409);
    await as(
      request(app)
        .get("/schedule")
        .query({ trainingMode: false, "$Family.TrainingSessionId$": 11 })
    ).expect(200);
    expect(service.searchSchedulesWithPagination.mock.calls.at(-1)[0]).toMatchObject({
      "$Family.TrainingSessionId$": null,
      "$Family.TrainingSet$": false
    });
  }
);

test("rejects a mixed-family merge before any related rows move", async () => {
  db.trainingSession.findOne.mockResolvedValue(null);
  db.sequelize.transaction.mockImplementation(fn => fn({ LOCK: { UPDATE: "UPDATE" } }));
  db.family.findAll.mockResolvedValue([{ id: 1 }]);
  await as(
    request(app)
      .post("/merge")
      .send({ primaryId: 1, secondaryIds: [2] })
  ).expect(409);
  expect(db.family.findAll.mock.calls[0][0].where).toMatchObject({
    TrainingSet: false,
    TrainingSessionId: null
  });
  expect(db.schedule.update).not.toHaveBeenCalled();
});

test("version 2 can never enter shared-table controllers, even with a matching header", async () => {
  db.trainingSession.findOne.mockResolvedValue({ ...session(11), scenarioVersion: 2 });
  await withSession(request(app).get("/family?trainingMode=true")).expect(403);
  await withSession(request(app).get("/schedule?trainingMode=true")).expect(403);
  await withSession(request(app).post("/write")).expect(403);
  expect(db.family.findAll).not.toHaveBeenCalled();
  expect(service.searchSchedulesWithPagination).not.toHaveBeenCalled();
});

jest.mock("../api/controllers/RTU", () => ({ get: jest.fn(), add: jest.fn(), remove: jest.fn() }));
jest.mock("../api/controllers/calendar", () => ({
  loadSyncAppointment: jest.fn(),
  syncAppointment: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  createSecondaryCalendar: jest.fn()
}));
jest.mock("../api/middleware/oAuth", () => Object.assign(jest.fn(), { withFailureStatus: () => jest.fn() }));
const integrations = express();
integrations.use("/RTU", require("../api/routes/RTU"));
integrations.use("/cal", require("../api/routes/calendar"));
integrations.use((err, req, res, next) => res.sendStatus(err.status || 500));
test.each([
  ["get", "/RTU/"],
  ["post", "/RTU/add"],
  ["post", "/RTU/remove"],
  ["post", "/cal/"],
  ["patch", "/cal/"],
  ["delete", "/cal/"],
  ["post", "/cal/appointments/1"],
  ["post", "/cal/createSecondaryCalendar"]
])("%s %s requires a token and blocks active training before reaching production", async (method, url) => {
  await request(integrations)
    [method](url)
    .expect(401);
  await as(request(integrations)[method](url)).expect(409);
  await withSession(request(integrations)[method](url)).expect(403);
});
