const fs = require("fs");
const os = require("os");
const path = require("path");
jest.mock("../../../jobs/scheduler", () => ({}));
jest.mock("../../controllers/log", () => ({ createLog: jest.fn() }));
jest.mock("../../models/DRDB", () => ({
  personnel: { findByPk: jest.fn() },
  lab: { findAll: jest.fn() },
  systemSetting: { findOrCreate: jest.fn(), findOne: jest.fn(), upsert: jest.fn() },
  sequelize: { transaction: jest.fn(fn => fn("transaction")) },
}));
const db = require("../dbSettings");
const model = require("../../models/DRDB");
const ops = require("../operationsSettings");
const env = { DB_HOST: "current", DB_PASS: "private", DB_NAME: "main" };
const originalEnv = process.env;
let folder, file, live, service, probe, input;
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...originalEnv };
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "drdb-test-"));
  file = path.join(folder, "settings.json");
  live = { ...env };
  probe = jest.fn(() => ({ authenticate: async () => {}, close: async () => {} }));
  service = db.createSettings(file, live, probe);
  input = { revision: service.read().revision, changes: {}, reset: false };
});
afterEach(() => {
  process.env = originalEnv;
  fs.rmSync(folder, { recursive: true, force: true });
  jest.restoreAllMocks();
});

test("saving keeps migration and runtime configuration stable until restart", async () => {
  input.changes = { DB_HOST: "pending", DB_PASS: "replacement", DB_PORT: 3307 };
  await expect(service.save(input)).rejects.toThrow(/Confirm/);
  const result = await service.save({ ...input, confirmDestination: true });
  expect(result.pending).toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/private|replacement/);
  expect(live).toEqual(env);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  await expect(service.save(input)).rejects.toThrow(/Reload/);
  const restarted = db.createSettings(file, live, probe);
  expect(live).toMatchObject({ DB_HOST: "pending", DB_PORT: "3307", DB_PASS: "replacement" });
  expect(restarted.read().pending).toBe(false);
  await restarted.save({ ...input, revision: restarted.read().revision, reset: true, confirmDestination: true });
  expect(live.DB_HOST).toBe("pending");
  expect(JSON.parse(fs.readFileSync(file))).toEqual({});
});
test("test and save both clear an explicit empty password and retain an omitted password", async () => {
  await service.testConnection(input);
  input.changes.DB_PASS = "";
  await service.testConnection(input);
  await service.save(input);
  expect(probe.mock.calls.map(call => call[2])).toEqual(["private", "", ""]);
  expect(JSON.parse(fs.readFileSync(file)).DB_PASS).toBe("");
});
test("changed server requires explicit credentials and failed tests cannot persist", async () => {
  input.changes.DB_PORT = 3307;
  await expect(service.testConnection(input)).rejects.toThrow(/password/);
  delete input.changes.DB_PORT;
  const close = jest.fn(async () => {});
  probe.mockReturnValueOnce({ authenticate: async () => { throw Error("private"); }, close });
  await expect(service.save(input)).rejects.toThrow(/^Connection failed/);
  expect(close).toHaveBeenCalled();
  expect(fs.existsSync(file)).toBe(false);
});
test("invalid files block startup without revealing secrets", () => {
  fs.writeFileSync(file, "private");
  expect(() => db.createSettings(file, live)).toThrow(/^Cannot load db-settings.json/);
});
test("demo mode blocks initialization", () => {
  db.disableForDemo();
  expect(() => db.initialize(folder)).toThrow(/disabled/);
});
test("read failures do not fall back to environmental policies", async () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  process.env.FAMILY_EMAIL_TRACKING_LABS = "9";
  process.env.PARKING_EXCLUDED_LABS = "Lab";
  const labs = [{ id: 9, LabName: "Lab" }];
  model.lab.findAll.mockResolvedValue(labs);
  model.systemSetting.findOne.mockRejectedValue(Error("offline"));
  await expect(ops.getEffective()).rejects.toThrow("offline");
  await expect(ops.getAutoRetireInactiveDays()).rejects.toThrow("offline");
  expect(await ops.getFamilyEmailTrackingLabIds()).toEqual([]);
  expect(await ops.getParkingExcludedLabIds(labs)).toEqual([]);
});
test("legacy thresholds survive and saved opt-outs override fallback lists", async () => {
  process.env.PERSONNEL_AUTO_RETIRE_INACTIVE_DAYS = "6000";
  process.env.FAMILY_EMAIL_TRACKING_LABS = "9";
  model.systemSetting.findOne.mockResolvedValue(null);
  expect(await ops.getAutoRetireInactiveDays()).toBe(6000);
  expect(await ops.getFamilyEmailTrackingLabIds()).toEqual([9]);
  model.systemSetting.findOne.mockResolvedValue({ SettingValue: "[]" });
  expect(await ops.getFamilyEmailTrackingLabIds()).toEqual([]);
});
test("canonical keys are reserved and all writes share the validated transaction", async () => {
  expect(ops.isReserved("  PárkingExcludedLabs ")).toBe(true);
  model.lab.findAll.mockResolvedValue([{ id: 9 }]);
  const changes = { parkingExcludedLabIds: [9], familyEmailTrackingLabIds: [], personnelAutoRetireInactiveDays: 365 };
  await expect(ops.save({ ...changes, personnelAutoRetireInactiveDays: 0 })).rejects.toMatchObject({ status: 400 });
  expect(model.systemSetting.upsert).not.toHaveBeenCalled();
  await ops.save(changes);
  expect(model.sequelize.transaction).toHaveBeenCalledTimes(1);
  expect(model.systemSetting.upsert).toHaveBeenCalledTimes(3);
  for (const [, options] of model.systemSetting.upsert.mock.calls) expect(options.transaction).toBe("transaction");
});

const controller = require("../../controllers/systemSetting");
const next = error => { throw error; };
const request = { userData: { id: 7 }, body: { familyEmailTrackingLabIds: [] } };

test.each([
  { Role: "RA", Active: true },
  { Role: "Admin", Active: false },
  { Role: "Admin", Active: true, Retired: true },
])("operations editor denies read and write for %j", async person => {
  model.personnel.findByPk.mockResolvedValue(person);
  const res = { sendStatus: jest.fn() };
  await controller.getOperationsSettings(request, res, next);
  await controller.saveOperationsSettings(request, res, next);
  expect(res.sendStatus.mock.calls).toEqual([[403], [403]]);
  expect(model.sequelize.transaction).not.toHaveBeenCalled();
});

test("generic writes cannot modify operations keys, including a matching stored key", async () => {
  const update = jest.fn();
  model.systemSetting.findOrCreate.mockResolvedValue([{ SettingKey: "FamilyEmailTrackingLabs", update }, false]);
  const res = { sendStatus: jest.fn() };
  for (const SettingKey of ["FAMILYEMAILTRACKINGLABS", "Other"]) {
    await controller.updateSetting({ body: { SettingKey, SettingValue: "[]" } }, res, next);
  }
  expect(res.sendStatus.mock.calls).toEqual([[403], [403]]);
  expect(update).not.toHaveBeenCalled();
});

test("admin policy writes are audited only after transaction success", async () => {
  const log = require("../../controllers/log");
  model.personnel.findByPk.mockResolvedValue({ Role: "Admin", Active: true });
  const res = { sendStatus: jest.fn() };
  model.systemSetting.upsert.mockRejectedValueOnce(Error("rollback"));
  await expect(controller.saveOperationsSettings(request, res, next)).rejects.toThrow("rollback");
  expect(log.createLog).not.toHaveBeenCalled();
  await controller.saveOperationsSettings(request, res, next);
  expect(res.sendStatus).toHaveBeenCalledWith(204);
  expect(log.createLog).toHaveBeenCalledTimes(1);
});
