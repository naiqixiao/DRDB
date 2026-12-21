const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const Sequelize = require("sequelize");
const patch = require("../api/utils/trainingSchemaPatch");
jest.mock("../api/models/DRDB", () => ({
  personnel: { findByPk: jest.fn() },
  trainingSession: { findOne: jest.fn(), create: jest.fn() },
  family: { count: jest.fn() },
  sequelize: { transaction: jest.fn() }
}));
jest.mock("../api/services/training/account", () => ({ configured: () => false }));
const db = require("../api/models/DRDB");
const app = express();
app.use("/api/training", require("../api/routes/training"));
const tx = { LOCK: { UPDATE: "UPDATE" } };
const oldKey = process.env.JWT_KEY;
beforeEach(() => {
  jest.resetAllMocks();
  process.env.JWT_KEY = "training-test";
  db.personnel.findByPk.mockResolvedValue({ id: 4, FK_Lab: 9, Active: 1, Retired: 0 });
  db.sequelize.transaction.mockImplementation(fn => fn(tx));
});
afterAll(() => {
  if (oldKey === undefined) delete process.env.JWT_KEY;
  else process.env.JWT_KEY = oldKey;
});
const getStatus = () =>
  request(app)
    .get("/api/training/status?FK_Lab=1&userId=3")
    .set("Authorization", "Bearer " + jwt.sign({ id: 4 }, process.env.JWT_KEY));

test("status requires authentication and current membership", async () => {
  await request(app)
    .get("/api/training/status")
    .expect(401);
  db.personnel.findByPk.mockResolvedValue({ Active: 0, FK_Lab: 9 });
  await getStatus().expect(403);
  expect(db.trainingSession.findOne).not.toHaveBeenCalled();
});

test("status scopes the projection to the authenticated owner without extending expiry", async () => {
  db.trainingSession.findOne.mockResolvedValue(null);
  await getStatus()
    .expect("Cache-Control", "no-store")
    .expect(200, { session: null, canStart: true, connected: false });
  const query = db.trainingSession.findOne.mock.calls[0][0];
  expect(query.where).toEqual({ FK_Personnel: 4 });
  expect(db.personnel.findByPk).toHaveBeenCalledWith(4, expect.anything());
});

test("migration preserves existing columns and adds a restricted foreign key once", async () => {
  const qi = {
    describeTable: jest
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValue({ trainingsessionid: {} }),
    addColumn: jest.fn()
  };
  await patch(qi);
  await patch(qi);
  expect(qi.addColumn).toHaveBeenCalledTimes(1);
  expect(qi.addColumn).toHaveBeenCalledWith(
    "Family",
    "TrainingSessionId",
    expect.objectContaining({ onDelete: "RESTRICT" })
  );
});

test("legacy family writes cannot set session ownership", async () => {
  const orm = new Sequelize("test", "", "", { dialect: "mysql", logging: false });
  const Family = require("../api/models/SequelizeAuto/Family")(orm, Sequelize);
  const Session = require("../api/models/trainingSession")(orm, Sequelize);
  Family.belongsTo(Session, { foreignKey: "TrainingSessionId" });
  expect(() => Family.build({ TrainingSessionId: 5 })).toThrow("server-managed");
  expect(Family.build({ TrainingSessionId: 5 }, { raw: true }).TrainingSessionId).toBe(5);
  await orm.close();
});

test("access fallback scopes to the authenticated owner and does not read the workspace", async () => {
  const access = () =>
    request(app)
      .get("/api/training/access?userId=88")
      .set("Authorization", "Bearer " + jwt.sign({ id: 4 }, process.env.JWT_KEY));
  await request(app)
    .get("/api/training/access")
    .expect(401);
  db.trainingSession.findOne
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: 7, FK_Lab: 9, scenarioVersion: 2, status: "failed" })
    .mockResolvedValueOnce({ id: 8, FK_Lab: 3, scenarioVersion: 2, status: "active" });
  await access()
    .expect("Cache-Control", "no-store")
    .expect(200, { session: null });
  await access().expect(200, { session: { id: 7, status: "failed" } });
  await access().expect(200, { session: { id: 8, status: "obsolete" } });
  const query = db.trainingSession.findOne.mock.calls[0][0];
  expect(query.where).toEqual({ FK_Personnel: 4 });
  expect(query.attributes).not.toContain("progress");
});
