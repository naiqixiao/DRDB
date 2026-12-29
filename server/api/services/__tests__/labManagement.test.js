jest.mock("../../models/DRDB", () => ({
  personnel: { findByPk: jest.fn(), count: jest.fn(), findAll: jest.fn() },
  personnelHistory: { findOne: jest.fn() },
  study: { findByPk: jest.fn(), count: jest.fn() },
  testingRoom: { findByPk: jest.fn() },
}));
const model = require("../../models/DRDB");
const manage = require("../../middleware/labManagement");
const admin = require("../../middleware/admin");

beforeEach(() => {
  jest.resetAllMocks();
  for (const table of [model.study, model.personnel, model.testingRoom]) {
    table.findByPk.mockImplementation(async id => ({ FK_Lab: id === 9 ? 2 : 1, Role: id === 8 ? "Admin" : "RA" }));
    if (table.count) table.count.mockImplementation(async ({ where }) => where.id.filter(id => id !== 9 && where.FK_Lab === 1).length);
  }
  model.personnel.findAll.mockResolvedValue([]);
  model.personnelHistory.findOne.mockResolvedValue(null);
});

async function check(action, body, role = "PI", extra = {}) {
  const req = { body, userData: { id: 1, lab: 1, role }, method: "POST", query: {}, params: {}, ...extra };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn(), sendStatus: jest.fn() };
  const next = jest.fn();
  await (action === "admin" ? admin : manage(action))(req, res, next);
  if (next.mock.calls.length) {
    expect(next).toHaveBeenCalledWith();
    return 200;
  }
  return res.status.mock.calls[0]?.[0] ?? res.sendStatus.mock.calls[0]?.[0];
}

describe.each(["PI", "Lab manager"])("%s", role => {
  test.each([
    ["lab", { lab: 1 }], ["google", { lab: "1" }], ["member", { id: 3, Role: "RA" }],
    ["roomCreate", {}], ["room", { id: 3 }], ["studyCreate", { FK_Personnel: 2, FK_TestingRoom: 3 }],
    ["study", { id: 3, PrerequisiteIds: [4, 5] }],
    ["experimenters", { studyId: 2, experimenters: [{ FK_Experimenter: 3 }] }],
    ["studies", { personnelId: 2, studies: [{ FK_Study: 3 }] }],
  ])("can manage own %s", async (action, body) => {
    expect(await check(action, body, role)).toBe(200);
  });
  test("assigns new personnel to the authenticated lab", async () => {
    const body = { Role: "RA", Email: "test@example.org" };
    expect(await check("signup", body, role)).toBe(200);
    expect(body).toMatchObject({ lab: 1, FK_Lab: 1 });
  });
  test.each([
    ["admin", {}], ["lab", { lab: 2 }], ["google", { lab: 2 }],
    ["member", { id: 8 }], ["member", { id: 9 }], ["member", { id: 1, Role: "Admin" }],
    ["signup", { Role: "Admin", Email: "a@example.org" }],
    ["batch", { newUsers: [{ Role: "RA", Email: "a@example.org", FK_Lab: 2 }] }],
    ["room", { id: 9 }], ["roomCreate", { FK_Lab: 2 }], ["study", { id: 9 }],
    ["study", { id: 2, FK_Lab: 2 }], ["study", { id: 2, FK_Personnel: 9 }],
    ["study", { id: 2, ExclusionIds: [9] }], ["studyCreate", { FK_TestingRoom: 9 }],
    ["studyCreate", { ParticipationRules: [{ operator: "ANY", studyIds: [9] }] }],
    ["studies", { personnelId: 2, studies: [{ FK_Study: 9 }] }],
    ["experimenters", { studyId: 9, experimenters: [] }],
    ["experimenters", { studyId: 3, experimenters: [{ FK_Experimenter: 9 }] }],
  ])("rejects unauthorized %s %j", async (action, body) => {
    expect(await check(action, body, role)).toBe(403);
  });
  test("protects current and historical administrator grants", async () => {
    const params = { id: "2" };
    expect(await check("member", { EventType: "joined", Role: "Admin" }, role, { params })).toBe(403);
    model.personnelHistory.findOne.mockResolvedValue({ id: 5 });
    expect(await check("member", {}, role, { params, method: "DELETE" })).toBe(403);
  });
  test("checks restoration and nested room deletion", async () => {
    model.personnel.findAll.mockResolvedValue([{ FK_Lab: 2, Retired: 1 }]);
    expect(await check("signup", { Email: "x@example.org", Role: "PI" }, role)).toBe(403);
    expect(await check("room", {}, role, { method: "DELETE", query: { testingRoomInfo: '{"id":9}' } })).toBe(403);
  });
});

test.each(["RA", "Staff", "Undergrad"])("%s cannot claim management access", async role => {
  expect(await check("member", { id: 2, role: "Admin" }, role)).toBe(403);
});
test("Admin retains system access", async () => {
  expect(await check("admin", {}, "Admin")).toBe(200);
  expect(await check("member", { id: 9 }, "Admin")).toBe(200);
});

test("room routes use live lab membership even when a signed session stays the same", async () => {
  const express = require("express");
  const request = require("supertest");
  const sessions = require("../sessionToken");
  jest.replaceProperty(process, "env", { ...process.env, JWT_KEY: require("crypto").randomBytes(32).toString("hex") });
  jest.doMock("../trainingService", () => ({ resolveAccess: async () => {} }));
  const app = express();
  app.use(express.json());
  app.use("/rooms", require("../../routes/testingRoom"));
  const actor = { id: 4, Role: "PI", FK_Lab: 1, Active: 1, Retired: 0, Email: "pi@example.org", Password: "fixture" };
  const token = sessions.issue(actor);
  model.personnel.findByPk.mockResolvedValue(actor);
  model.testingRoom.update = jest.fn().mockResolvedValue([1]);
  const update = () => request(app).post("/rooms").set("Authorization", "Bearer " + token).send({ id: 3, name: "Red" });
  try {
    await update().expect(200);
    expect(model.testingRoom.update).toHaveBeenCalledWith(expect.anything(), { where: { id: 3, FK_Lab: 1 } });
    actor.FK_Lab = 2;
    await update().expect(403);
    actor.FK_Lab = 1;
    actor.Role = "RA";
    await update().expect(403);
    expect(model.testingRoom.update).toHaveBeenCalledTimes(1);
  } finally {
    jest.restoreAllMocks();
  }
});

test.each(["GradStudent", "PostDoc"])("%s can create and edit local studies without gaining management rights", async role => {
  const draft = { FK_Personnel: 2, FK_TestingRoom: 3 };
  expect(await check("studyCreate", draft, role)).toBe(200);
  expect(draft.FK_Lab).toBe(1);
  expect(await check("study", { id: 3, Completed: true }, role)).toBe(200);
  expect(await check("studyCreate", { FK_Lab: 2 }, role)).toBe(403);
  expect(await check("study", { id: 9 }, role)).toBe(403);
  expect(await check("study", { id: 3, FK_Personnel: 9 }, role)).toBe(403);
  expect(await check("study", {}, role, { method: "DELETE", query: { id: 3 } })).toBe(403);
  expect(await check("experimenters", { studyId: 3 }, role)).toBe(403);
  expect(await check("study", { id: 3 }, "RA")).toBe(403);
  expect(await check("study", {}, "PI", { method: "DELETE", query: { id: 3 } })).toBe(200);
});

test.each(["GradStudent", "PostDoc"])("%s can assign and remove experimenters only within their lab", async role => {
  const row = { FK_Study: 3, FK_Experimenter: 2 };
  for (const [action, anchor, other] of [
    ["experimenters", "studyId", "FK_Experimenter"],
    ["studies", "personnelId", "FK_Study"],
  ]) {
    const local = { [anchor]: action === "experimenters" ? 3 : 2, [action]: [row] };
    expect(await check(action, local, role)).toBe(200);
    expect(await check(action, { ...local, [action]: [] }, role)).toBe(200);
    expect(await check(action, { [anchor]: 9, [action]: [] }, role)).toBe(403);
    expect(await check(action, { ...local, [action]: [row, { ...row, [other]: 9 }] }, role)).toBe(403);
    expect(await check(action, local, "RA")).toBe(403);
  }
});

describe.each(["GradStudent", "PostDoc"])("%s personnel supervision", role => {
  test.each(["RA", "Undergrad"])("can invite, edit, change status, manage history and retire a local %s", async target => {
    model.personnel.findByPk.mockResolvedValue({ FK_Lab: 1, Role: target });
    const person = { Email: "member@example.org", Role: target };
    expect(await check("signup", person, role)).toBe(200);
    expect(person.FK_Lab).toBe(1);
    expect(await check("batch", { newUsers: [person] }, role)).toBe(200);
    expect(await check("member", { id: 3, Active: false }, role)).toBe(200);
    expect(await check("member", { Role: target === "RA" ? "Undergrad" : "RA" }, role,
      { method: "PATCH", params: { id: "3" } })).toBe(200);
    expect(await check("member", {}, role, { method: "DELETE", query: { id: 3 } })).toBe(200);
  });

  test.each(["Staff", "PI", "Lab manager", "Admin", "PostDoc", "GradStudent"])("cannot create, promote, restore or edit a %s", async restricted => {
    const person = { Email: "member@example.org", Role: restricted };
    expect(await check("signup", person, role)).toBe(403);
    expect(await check("batch", { newUsers: [{ ...person, Role: "RA" }, person] }, role)).toBe(403);
    expect(await check("member", { Role: restricted }, role, { params: { id: "2" } })).toBe(403);
    model.personnel.findByPk.mockResolvedValue({ FK_Lab: 1, Role: restricted });
    expect(await check("member", { id: 2, Role: "RA" }, role)).toBe(403);
    model.personnel.findAll.mockResolvedValue([{ FK_Lab: 1, Role: restricted, Retired: 1 }]);
    expect(await check("signup", { ...person, Role: "RA" }, role)).toBe(403);
  });

  test("rejects transfers, cross-lab edits and former administrators", async () => {
    expect(await check("member", { id: 9 }, role)).toBe(403);
    expect(await check("member", { id: 2, FK_Lab: 2 }, role)).toBe(403);
    expect(await check("signup", { Role: "RA", FK_Lab: 2, Email: "test@example.org" }, role)).toBe(403);
    model.personnelHistory.findOne.mockResolvedValue({ id: 6 });
    expect(await check("member", { id: 2 }, role)).toBe(403);
  });
});

test("recalculating history cannot reinstate a role outside the supervisor's authority", async () => {
  const { syncCurrentPersonnelRole } = require("../personnelHistoryService");
  model.personnelHistory.findOne.mockResolvedValue({ Role: "PI" });
  await expect(syncCurrentPersonnelRole(model, 2, {}, ["RA", "Undergrad"])).rejects.toMatchObject({ status: 403 });
});
