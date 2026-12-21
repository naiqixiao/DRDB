const express = require("express");
const jwt = require("jsonwebtoken");
const request = require("supertest");
jest.mock("../api/models/DRDB", () => ({
  personnel: { findByPk: jest.fn() },
  trainingSession: { findOne: jest.fn() },
  family: { build: jest.fn(), findOne: jest.fn(), count: jest.fn(), create: jest.fn() },
  child: { findOne: jest.fn(), findAll: jest.fn(), create: jest.fn(), update: jest.fn() },
  sibling: { bulkCreate: jest.fn() },
  conversations: { create: jest.fn(), findOne: jest.fn(), destroy: jest.fn() },
  sequelize: { transaction: jest.fn() }
}));
jest.mock("../api/services/familyService", () => ({}));
jest.mock("../api/services/reengagementService", () => ({}));
jest.mock("../api/controllers/log", () => ({ createLog: jest.fn() }));
const db = require("../api/models/DRDB");
const app = express();
app.use(express.json());
for (const name of ["family", "child", "conversation"]) app.use("/" + name, require("../api/routes/" + name));
app.use((err, req, res, next) => res.status(err.status || 500).json({ message: err.message }));
const tx = { LOCK: { UPDATE: "UPDATE" } };
const oldKey = process.env.JWT_KEY;
let session;
const auth = call => call.set("Authorization", "Bearer " + jwt.sign({ id: 7 }, process.env.JWT_KEY));
const practice = call => auth(call).set("X-Training-Session", "42");
beforeEach(() => {
  jest.resetAllMocks();
  process.env.JWT_KEY = "practice-test";
  session = {
    id: 42,
    status: "active",
    FK_Lab: 3,
    level: "basic",
    lastActivityAt: new Date(Date.now() - 1000),
    expiresAt: new Date(Date.now() + 90000),
    update: jest.fn()
  };
  db.trainingSession.findOne.mockResolvedValue(session);
  db.personnel.findByPk.mockResolvedValue({ id: 7, FK_Lab: 3, Active: 1 });
  db.sequelize.transaction.mockImplementation(fn => fn(tx));
  db.family.findOne.mockResolvedValue({ id: 9, update: jest.fn() });
  db.child.findAll.mockResolvedValue([]);
  db.child.create.mockImplementation(async data => ({ ...data, id: 12 }));
  db.conversations.create.mockImplementation(async data => ({ ...data, id: 22 }));
});
afterAll(() => {
  if (oldKey === undefined) delete process.env.JWT_KEY;
  else process.env.JWT_KEY = oldKey;
});

test.each(["/family/add", "/child/add", "/child", "/family", "/conversation"])(
  "training cannot write through %s",
  async url => {
    await practice(request(app).post(url))
      .send({ id: 9, FK_Family: 9 })
      .expect(403);
    expect(db.sequelize.transaction).not.toHaveBeenCalled();
    expect(db.family.build).not.toHaveBeenCalled();
    expect(db.child.create).not.toHaveBeenCalled();
    expect(db.conversations.create).not.toHaveBeenCalled();
  }
);
test("working mode cannot use a practice parent or delete a practice note", async () => {
  db.trainingSession.findOne.mockResolvedValue(null);
  db.family.count.mockResolvedValue(0);
  await auth(request(app).post("/child/add"))
    .send({ FK_Family: 9 })
    .expect(404);
  await auth(request(app).delete("/conversation?id=23")).expect(404);
  expect(db.child.create).not.toHaveBeenCalled();
  expect(db.conversations.destroy).not.toHaveBeenCalled();
});

test("bulk routes stay unavailable even with a valid training header", async () => {
  for (const url of ["/child/updateAge", "/child/addBatch", "/child/merge", "/family/addBatch"]) {
    await practice(request(app).post(url))
      .send({ id: 3 })
      .expect(403);
  }
  expect(db.sequelize.transaction).not.toHaveBeenCalled();
});

test.each(["/family/add", "/family/addBatch"])("reject old practice imports on %s", async url => {
  db.trainingSession.findOne.mockResolvedValue(null);
  const row = { NamePrimary: "Practice", TrainingSet: 1 };
  await auth(request(app).post(url))
    .send(url.endsWith("Batch") ? [row] : row)
    .expect(409);
  expect(db.family.create).not.toHaveBeenCalled();
});
