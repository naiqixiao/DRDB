jest.mock('../../models/DRDB', () => ({
  schedule: { findAll: jest.fn() },
  lab: { findAll: jest.fn() },
  systemSetting: { findOne: jest.fn() },
}));
jest.mock('../../controllers/log', () => ({ createLog: jest.fn() }));

const model = require('../../models/DRDB');
const scheduleController = require('../../controllers/schedule');
const lead = { Name: 'Lead Person', Email: 'lead@lab.ca', Phone: '905-000-0000', Password: 'secret' };
const exp = { Name: 'RA Person', Email: 'ra@lab.ca', Phone: null };

function appt(StudyType, StudyName = 'Study A') {
  return {
    Study: { StudyName, StudyType, Lab: { id: 1, LabName: 'Baby Lab' }, PointofContact: lead },
    PrimaryExperimenter: [exp],
  };
}

test.each([[false, true, {}], [true, false, undefined]])('parking access enabled=%s login=%s', async (enabled, login, userData) => {
  const settings = { ParkingEnabled: enabled, ParkingOnLogin: login };
  model.systemSetting.findOne.mockImplementation(({ where }) => where.SettingKey in settings
    ? { SettingValue: JSON.stringify(settings[where.SettingKey]) } : null);
  const res = { sendStatus: jest.fn() };
  model.schedule.findAll.mockClear();
  await scheduleController.parkingBoard({ userData }, res, jest.fn());
  expect(res.sendStatus).toHaveBeenCalledWith(403);
  expect(model.schedule.findAll).not.toHaveBeenCalled();
});

test('staff board filters hidden studies and empty visits and uses configured capacity', async () => {
  const settings = { ParkingOnLogin: 'false', ParkingHiddenLabs: '[1]', ParkingSpots: '5' };
  model.systemSetting.findOne.mockImplementation(({ where }) => settings[where.SettingKey]
    ? { SettingValue: settings[where.SettingKey] } : null);
  const visible = appt('EEG');
  visible.Study.Lab = { id: 2, LabName: 'Visible' };
  model.lab.findAll.mockResolvedValue([{ id: 1 }, visible.Study.Lab]);
  model.schedule.findAll.mockResolvedValue([{ Appointments: [appt('EEG')] }, { Appointments: [appt('EEG'), visible] }]);
  const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
  await scheduleController.parkingBoard({ userData: { id: 7 } }, res, jest.fn());
  expect(res.send).toHaveBeenCalledWith(expect.objectContaining({
    parkingSpots: 5, labs: [expect.objectContaining({ id: 2 })],
    visits: [expect.objectContaining({ studies: [expect.objectContaining({ labId: 2 })] })],
  }));
});

test.each([{ parkingSpots: 0 }, { parkingSpots: 1.5 }, { parkingEnabled: 'false' }, { parkingHiddenLabIds: [1, 1] }])(
  'rejects invalid parking changes %j', async changes => {
    await expect(require('../operationsSettings').save(changes)).rejects.toMatchObject({ status: 400 });
  }
);

test('only signed-in staff can load staff emails', async () => {
  model.systemSetting.findOne.mockResolvedValue(null);
  model.lab.findAll.mockResolvedValue([]);
  model.schedule.findAll.mockResolvedValue([]);
  const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
  for (const [userData, allowed] of [[undefined, false], [{ id: 7 }, true]]) {
    model.schedule.findAll.mockClear();
    await scheduleController.parkingBoard({ userData }, res, jest.fn());
    const [appointment] = model.schedule.findAll.mock.calls[0][0].include;
    const [study, experimenter] = appointment.include;
    for (const person of [study.include[1], experimenter]) {
      expect(person.attributes.includes('Email')).toBe(allowed);
      expect(person.attributes).toContain('Phone');
    }
  }
});
