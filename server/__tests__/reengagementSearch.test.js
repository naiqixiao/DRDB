// Recruitment search lets a child with an active exception through for that
// study only; every other filter still applies.
jest.mock('../api/models/DRDB', () => ({
  child: { findAll: jest.fn() },
  study: { findOne: jest.fn() },
  appointment: { findAll: jest.fn() },
  reengagementException: { findAll: jest.fn() },
}));
jest.mock('../api/controllers/log', () => ({ createLog: jest.fn() }));

const { Op } = require('sequelize');
const model = require('../api/models/DRDB');
const childController = require('../api/controllers/child');

async function search(query) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await childController.search({ query }, res, next);
  expect(next).not.toHaveBeenCalled();
  return res;
}

beforeEach(() => {
  jest.clearAllMocks();
  model.appointment.findAll.mockResolvedValue([{ FK_Child: 3, FK_Study: 5, Schedule: { Status: 'Rejected', Completed: 1 } }]);
  model.study.findOne.mockResolvedValue({ id: 5, StudyType: 'Online', Appointments: [{ FK_Child: 3 }, { FK_Child: 4 }] });
});

test('only children without an active exception stay excluded, and the others are flagged', async () => {
  model.reengagementException.findAll.mockResolvedValue([{ FK_Child: 3 }]);
  model.child.findAll.mockResolvedValue([{ id: 3 }, { id: 8 }]);

  const res = await search({ studyID: '5', minAge: '1', maxAge: '24' });

  const { where } = model.child.findAll.mock.calls[0][0];
  expect(where.id).toEqual({ [Op.notIn]: [4] });
  expect(where['$Family.NoMoreContact$']).toBe(0);
  expect(model.reengagementException.findAll.mock.calls[0][0].where).toMatchObject({
    FK_Study: 5, RevokedAt: null, FK_Appointment_Used: null,
  });
  const children = res.json.mock.calls[0][0];
  expect(children.find((child) => child.id === 3).Reengagement).toBe(true);
  expect(children.find((child) => child.id === 8).Reengagement).toBeUndefined();
});

test('without exceptions every earlier participant stays excluded', async () => {
  model.reengagementException.findAll.mockResolvedValue([]);
  model.child.findAll.mockResolvedValue([]);

  await search({ studyID: '5', minAge: '1', maxAge: '24' });

  expect(model.child.findAll.mock.calls[0][0].where.id).toEqual({ [Op.notIn]: [3, 4] });
});


test('a reopened prior appointment stays out of recruitment despite an outstanding approval', async () => {
  model.reengagementException.findAll.mockResolvedValue([{ FK_Child: 3 }]);
  model.appointment.findAll.mockResolvedValue([{ FK_Child: 3, FK_Study: 5, Schedule: { Status: 'TBD', Completed: 0 } }]);
  model.child.findAll.mockResolvedValue([]);
  await search({ studyID: '5', minAge: '1', maxAge: '24' });
  expect(model.child.findAll.mock.calls[0][0].where.id).toEqual({ [Op.notIn]: [3, 4] });
});
