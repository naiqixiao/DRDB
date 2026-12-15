jest.mock('../api/models/DRDB', () => ({
  personnel: { findByPk: jest.fn() },
  lab: { findByPk: jest.fn() },
  systemSetting: { findOrCreate: jest.fn() },
  sequelize: { transaction: jest.fn((_options, work) => work('tx')) },
}));
jest.mock('../jobs/scheduler', () => ({}));

const model = require('../api/models/DRDB');
const { updateSetting } = require('../api/controllers/systemSetting');

const settingKey = 'LabReengagementApproval_7';
const next = (error) => { throw error; };

function request(key = settingKey) {
  return { userData: { id: 3 }, body: { SettingKey: key, SettingValue: 'true' } };
}

function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

beforeEach(() => {
  jest.clearAllMocks();
  model.personnel.findByPk.mockResolvedValue({ Role: 'Lab manager', FK_Lab: 7, Active: 1 });
});

test('a lab manager changes their own policy under the same lab lock as appointment saves', async () => {
  const update = jest.fn();
  model.systemSetting.findOrCreate.mockResolvedValue([{ SettingKey: settingKey, update }, false]);
  const res = response();
  await updateSetting(request(), res, next);
  expect(model.lab.findByPk).toHaveBeenCalledWith(7, expect.objectContaining({ lock: true, transaction: 'tx' }));
  expect(update).toHaveBeenCalledWith({ SettingKey: settingKey, SettingValue: 'true' }, { transaction: 'tx' });
  expect(res.status).toHaveBeenCalledWith(200);
});

test.each([
  { Role: 'RA', FK_Lab: 7, Active: 1 },
  { Role: 'PI', FK_Lab: 8, Active: 1 },
  { Role: 'PI', FK_Lab: 7, Active: 0 },
])('denies policy changes for an unauthorized account (%j)', async (person) => {
  model.personnel.findByPk.mockResolvedValue(person);
  const res = response();
  await updateSetting(request(), res, next);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(model.systemSetting.findOrCreate).not.toHaveBeenCalled();
});

test('generic setting updates cannot modify a protected row returned by the database', async () => {
  const update = jest.fn();
  model.systemSetting.findOrCreate.mockResolvedValue([{ SettingKey: settingKey, update }, false]);
  const res = response();
  await updateSetting(request('AlternateKey'), res, next);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(update).not.toHaveBeenCalled();
});
