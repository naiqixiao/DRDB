jest.mock("../api/models/DRDB", () => ({
  personnel: { findAll: jest.fn(), findByPk: jest.fn() },
  trainingSession: { findAll: jest.fn() },
  trainingResult: { findAll: jest.fn(), create: jest.fn() }
}));
const express = require("express");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const db = require("../api/models/DRDB");
const { attempt, archive } = require("../api/services/training/progress");
const app = express();
app.use("/training", require("../api/routes/training"));
const original = process.env.JWT_KEY;
const t = "2026-12-01T11:00:00.000Z",
  later = "2026-12-02T14:00:00.000Z";
const done = { history: t, family: t, recruit: t, confirm: t, move: later, cancel: t };
const result = {
  sessionId: 10,
  level: "basic",
  endedAt: later,
  hasStudy: true,
  milestones: done,
  FK_Personnel: 2,
  FK_Lab: 5
};
const get = () =>
  request(app)
    .get("/training/progress?FK_Lab=99")
    .set("Authorization", "Bearer " + jwt.sign({ id: 1 }, process.env.JWT_KEY));
beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_KEY = "local-test-only";
  db.personnel.findByPk.mockResolvedValue({ id: 1, Active: 1, Retired: 0, Role: "PI", FK_Lab: 5 });
  db.personnel.findAll.mockResolvedValue([
    { id: 2, Name: "A", Role: "RA" },
    { id: 3, Name: "B", Role: "RA" }
  ]);
  db.trainingResult.findAll.mockResolvedValue([result]);
  db.trainingSession.findAll.mockResolvedValue([
    {
      id: 11,
      FK_Personnel: 2,
      level: "full",
      status: "paused",
      simulatedEmail: "private",
      progress: {
        workspace: {
          studyId: 8,
          done: { history: t },
          families: ["private"],
          resources: { calendar: "private" }
        }
      }
    }
  ]);
});
afterAll(() => {
  if (original === undefined) delete process.env.JWT_KEY;
  else process.env.JWT_KEY = original;
});
test("server enforces trainer permissions", async () => {
  await request(app)
    .get("/training/progress")
    .expect(401);
  db.personnel.findByPk.mockResolvedValue({ id: 1, Active: 1, Retired: 0, Role: "RA", FK_Lab: 5 });
  await get().expect(403);
  expect(db.personnel.findAll).not.toHaveBeenCalled();
});
test.each(["Admin", "PI", "Lab manager"])(
  "%s sees only their lab's minimal history and latest attempts",
  async Role => {
    db.personnel.findByPk.mockResolvedValue({ id: 1, Active: 1, Retired: 0, Role, FK_Lab: 5 });
    const res = await get()
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(res.text).not.toContain("private");
    expect(res.body[0].attempts[0]).toMatchObject({ state: "paused", count: 1, total: 6, completedAt: null });
    expect(res.body[0].attempts[1]).toMatchObject({ state: "ended", count: 5, total: 5, completedAt: later });
    expect(res.body[1].attempts).toEqual([]);
    for (const table of [db.personnel, db.trainingSession, db.trainingResult])
      expect(table.findAll.mock.calls[0][0].where.FK_Lab).toBe(5);
  }
);
test("limited, missing offer and partially rescheduled attempts do not qualify", () => {
  expect(attempt({ ...result, hasStudy: false })).toMatchObject({
    limited: true,
    count: 2,
    total: 2,
    completedAt: null
  });
  expect(attempt({ ...result, level: "full" })).toMatchObject({ total: 6, count: 5, completedAt: null });
  expect(attempt({ ...result, milestones: { ...done, cancel: null } })).toMatchObject({
    count: 4,
    completedAt: null
  });
  expect(attempt({ ...result, level: "full", milestones: { ...done, offer: t } }).completedAt).toBe(later);
});
test("archive keeps only milestone timestamps in the cleanup transaction", async () => {
  await archive(
    { id: 10, FK_Personnel: 2, FK_Lab: 5, level: "basic", simulatedEmail: "private", lastActivityAt: t },
    { studyId: 1, done: { ...done, other: "private" }, families: ["private"] },
    "tx"
  );
  const [row, opts] = db.trainingResult.create.mock.calls[0];
  expect(row.milestones).toEqual(done);
  expect(JSON.stringify(row)).not.toContain("private");
  expect(opts.transaction).toBe("tx");
});
