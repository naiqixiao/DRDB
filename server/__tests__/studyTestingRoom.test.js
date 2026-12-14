jest.mock("../api/models/DRDB", () => ({
  sequelize: { transaction: jest.fn((callback) => callback({})) },
  study: { create: jest.fn(), findByPk: jest.fn(), findOne: jest.fn(), update: jest.fn() },
  studyAgeGroup: { destroy: jest.fn() },
}));
jest.mock("../api/controllers/log", () => ({ createLog: jest.fn() }));
jest.mock("../api/services/personnelHistoryService", () => ({ recordPersonnelHistory: jest.fn() }));

const model = require("../api/models/DRDB");
const controller = require("../api/controllers/study");

const existingStudy = {
  id: 10,
  StudyName: "Infant Language",
  FK_Lab: 2,
  FK_Personnel: 3,
  Completed: true,
  Description: "Existing study",
  AgeGroups: [{ MinAge: 3, MaxAge: 6 }],
};

async function write(action, body) {
  const res = { status: jest.fn().mockReturnThis(), send: jest.fn(), json: jest.fn() };
  await controller[action]({ body }, res, (error) => { throw error; });
  expect(res.status).toHaveBeenCalledWith(200);
  return res.send.mock.calls[0][0];
}

beforeEach(() => {
  jest.clearAllMocks();
  model.study.create.mockResolvedValue(existingStudy);
  model.study.findByPk.mockResolvedValue(existingStudy);
});

test.each([5, null])("room-only update saves %p without overwriting other study data", async (roomId) => {
  model.study.findOne.mockResolvedValue({ ...existingStudy, FK_TestingRoom: roomId });

  const saved = await write("update", { id: existingStudy.id, FK_TestingRoom: roomId });

  expect(model.study.update).toHaveBeenCalledWith(
    { FK_TestingRoom: roomId },
    expect.objectContaining({ where: { id: existingStudy.id } })
  );
  expect(model.studyAgeGroup.destroy).not.toHaveBeenCalled();
  expect(saved).toEqual({ ...existingStudy, FK_TestingRoom: roomId });
});

test("study creation writes the selected testing room", async () => {
  model.study.findOne.mockResolvedValue({ ...existingStudy, FK_TestingRoom: 5 });
  const { StudyName, FK_Lab, FK_Personnel } = existingStudy;

  await write("create", { StudyName, FK_Lab, FK_Personnel, FK_TestingRoom: 5 });

  expect(model.study.create).toHaveBeenCalledWith(
    expect.objectContaining({ FK_TestingRoom: 5 }),
    expect.anything()
  );
});

test("a full study edit writes the room and other updated fields", async () => {
  model.study.findOne.mockResolvedValue({ ...existingStudy, FK_TestingRoom: 5 });
  const { id, StudyName, FK_Lab, FK_Personnel } = existingStudy;

  await write("update", { id, StudyName, FK_Lab, FK_Personnel, FK_TestingRoom: 5, Completed: true, AgeGroups: [] });

  expect(model.study.update).toHaveBeenCalledWith(
    expect.objectContaining({ StudyName, FK_TestingRoom: 5, Completed: true }),
    expect.objectContaining({ where: { id } })
  );
  expect(model.studyAgeGroup.destroy).toHaveBeenCalled();
});
