jest.mock("../../models/DRDB", () => ({
  sequelize: { transaction: jest.fn() },
  appointment: { findByPk: jest.fn(), count: jest.fn(), destroy: jest.fn() },
  schedule: { findByPk: jest.fn(), update: jest.fn() },
  experimenterAssignment: { destroy: jest.fn() },
  experimenterAssignment_2nd: { destroy: jest.fn() },
}));
jest.mock("../log", () => ({ createLog: jest.fn() }));
jest.mock("googleapis", () => ({ google: { options: jest.fn() } }));

const model = require("../../models/DRDB");
const log = require("../log");
const controller = require("../appointment");
const transaction = { id: "delete" };
const row = { id: 7, FK_Schedule: 4, FK_Study: 2, FK_Child: 3 };
const req = { query: { id: "7" }, userData: { id: 1 } };
const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  model.sequelize.transaction.mockImplementation((options, work) => work(transaction));
  model.appointment.findByPk.mockResolvedValue(row);
  model.schedule.findByPk.mockResolvedValue({ id: 4 });
  model.appointment.count.mockResolvedValue(1);
});

test("locks before counting and snapshots the last appointment in the deletion transaction", async () => {
  await controller.delete(req, res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(model.sequelize.transaction).toHaveBeenCalledWith(
    { isolationLevel: "READ COMMITTED" }, expect.any(Function)
  );
  expect(model.appointment.findByPk).toHaveBeenCalledWith("7", expect.objectContaining({ transaction, lock: true }));
  expect(model.schedule.findByPk).toHaveBeenCalledWith(4, expect.objectContaining({ transaction, lock: true }));
  expect(model.schedule.findByPk.mock.invocationCallOrder[0]).toBeLessThan(model.appointment.count.mock.invocationCallOrder[0]);
  expect(model.appointment.count).toHaveBeenCalledWith({ where: { FK_Schedule: 4 }, transaction });
  expect(model.schedule.update).toHaveBeenCalledWith(
    { SnapshotStudyId: 2, SnapshotChildId: 3 },
    { where: { id: 4, SnapshotStudyId: null }, transaction }
  );
  for (const assignment of [model.experimenterAssignment, model.experimenterAssignment_2nd]) {
    expect(assignment.destroy).toHaveBeenCalledWith({ where: { FK_Appointment: 7 }, transaction });
  }
  expect(model.appointment.destroy).toHaveBeenCalledWith({ where: { id: 7 }, transaction });
  expect(log.createLog).toHaveBeenCalledWith("Appointment Delete", req.userData, expect.stringContaining("(4)"));
});

test("does not snapshot while other appointments remain", async () => {
  model.appointment.count.mockResolvedValue(2);
  await controller.delete(req, res);
  expect(model.schedule.update).not.toHaveBeenCalled();
  expect(model.appointment.destroy).toHaveBeenCalled();
});

test("a failed delete rejects the transaction callback so Sequelize can roll back", async () => {
  const error = new Error("delete failed");
  model.appointment.destroy.mockRejectedValueOnce(error);
  await controller.delete(req, res);
  expect(model.schedule.update).toHaveBeenCalled();
  await expect(model.sequelize.transaction.mock.results[0].value).rejects.toBe(error);
  expect(log.createLog).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(500);
});
