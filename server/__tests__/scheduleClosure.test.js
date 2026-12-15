// Step 2 of auto completion and the staff paths record how a schedule was closed.
jest.mock('../api/models/DRDB', () => ({
  sequelize: { transaction: jest.fn(async (fn) => fn('tx')) },
  schedule: { findAll: jest.fn(), update: jest.fn() },
  systemSetting: { findAll: jest.fn() },
  family: {},
}));
jest.mock('../api/controllers/log', () => ({ createLog: jest.fn() }));
jest.mock('../api/services/googleCalendarService', () => ({}));

const { Op } = require('sequelize');
const model = require('../api/models/DRDB');
const log = require('../api/controllers/log');
const { autoCompletion, closeStaleSchedules } = require('../api/controllers/autoCompletion');
const { applyClosureFields } = require('../api/services/scheduleService');

const STALE = ['TBD', 'Rescheduling', 'No Show', 'Cancelled'];

beforeEach(() => {
  jest.clearAllMocks();
  model.schedule.update.mockResolvedValue([0]);
  model.systemSetting.findAll.mockResolvedValue([]);
  model.schedule.findAll.mockResolvedValue([]);
});

describe('closeStaleSchedules', () => {
  const cutoff = new Date('2026-12-01T00:00:00Z');

  test('records closure details with one update per prior status, in a transaction', async () => {
    model.schedule.update.mockImplementation(async (values) => [values.StatusBeforeClosure === 'TBD' ? 2 : 1]);

    const closed = await closeStaleSchedules([1, 2, 3, 4, 5], cutoff);

    expect(closed).toBe(5);
    expect(model.sequelize.transaction).toHaveBeenCalledTimes(1);
    expect(model.schedule.update).toHaveBeenCalledTimes(4);
    STALE.forEach((status, i) => {
      const [values, options] = model.schedule.update.mock.calls[i];
      expect(values).toEqual({
        Status: 'Rejected',
        Completed: true,
        ClosedBy: 'auto-completion',
        ClosedAt: expect.any(Date),
        StatusBeforeClosure: status,
      });
      expect(options.transaction).toBe('tx');
    });
  });

  test('re-checks the selection so a schedule changed by staff is left alone', async () => {
    await closeStaleSchedules([7], cutoff);

    const { where } = model.schedule.update.mock.calls[0][1];
    expect(where).toEqual({
      id: { [Op.in]: [7] },
      Status: 'TBD',
      Completed: 0,
      updatedAt: { [Op.lt]: cutoff },
    });
  });

  test('all schedules in one run share the same ClosedAt', async () => {
    await closeStaleSchedules([1, 2], cutoff);

    const stamps = model.schedule.update.mock.calls.map(([values]) => values.ClosedAt.getTime());
    expect(new Set(stamps).size).toBe(1);
  });

  test('does nothing when there are no schedules', async () => {
    expect(await closeStaleSchedules([], cutoff)).toBe(0);
    expect(model.sequelize.transaction).not.toHaveBeenCalled();
  });
});

describe('autoCompletion step 2', () => {
  const isStep2Query = ({ where }) => where.Status && where.Status[Op.in];

  test('closes the stale schedules it finds and logs the number actually closed', async () => {
    model.schedule.findAll.mockImplementation(async (query) => (isStep2Query(query) ? [{ id: 1 }, { id: 2 }] : []));
    model.schedule.update.mockImplementation(async (values) => [values.StatusBeforeClosure === 'TBD' ? 1 : 0]);

    await autoCompletion();

    const step2Updates = model.schedule.update.mock.calls.filter(([values]) => values.ClosedBy === 'auto-completion');
    expect(step2Updates).toHaveLength(4);
    expect(step2Updates[0][1].where.id).toEqual({ [Op.in]: [1, 2] });
    expect(log.createLog).toHaveBeenCalledWith(
      'Auto Completion', {}, 'closed 1 stale schedule(s) as Rejected (threshold: 13 days inactive).'
    );
  });

  test('a lab with a custom threshold gets its own query and cutoff', async () => {
    model.systemSetting.findAll.mockResolvedValue([
      { SettingKey: 'LabSettings_3', SettingValue: JSON.stringify({ autoCompletion: true, staleScheduleDays: 5 }) },
    ]);

    await autoCompletion();

    const step2Queries = model.schedule.findAll.mock.calls.map(([q]) => q).filter(isStep2Query);
    expect(step2Queries).toHaveLength(2);
    expect(step2Queries[1].where['$Family.AssignedLab$']).toEqual({ [Op.in]: [3] });
    const [defaultCutoff, labCutoff] = step2Queries.map((q) => q.where.updatedAt[Op.lt].getTime());
    expect(labCutoff - defaultCutoff).toBe(8 * 24 * 60 * 60 * 1000);
  });

  test('a lab that turned auto completion off is excluded', async () => {
    model.systemSetting.findAll.mockResolvedValue([
      { SettingKey: 'LabSettings_4', SettingValue: JSON.stringify({ autoCompletion: false }) },
    ]);

    await autoCompletion();

    const step2Queries = model.schedule.findAll.mock.calls.map(([q]) => q).filter(isStep2Query);
    expect(step2Queries).toHaveLength(1);
    expect(step2Queries[0].where['$Family.AssignedLab$'][Op.or][0]).toEqual({ [Op.notIn]: [4] });
  });

  test('no stale schedules means no updates and no log entry', async () => {
    await autoCompletion();

    expect(model.schedule.update).not.toHaveBeenCalled();
    expect(log.createLog).not.toHaveBeenCalled();
  });
});

describe('applyClosureFields', () => {
  test('a schedule created as Rejected is recorded as closed by staff', () => {
    const info = applyClosureFields({ Status: 'Rejected' }, { creating: true });
    expect(info.ClosedBy).toBe('staff');
    expect(info.ClosedAt).toBeInstanceOf(Date);
    expect(info).not.toHaveProperty('StatusBeforeClosure');
  });

  test('a schedule created with another status has no closure fields', () => {
    const info = applyClosureFields({ Status: 'TBD' }, { creating: true });
    expect(info).not.toHaveProperty('ClosedBy');
    expect(info).not.toHaveProperty('ClosedAt');
  });

  test('values sent by the client are ignored', () => {
    const info = applyClosureFields(
      { Status: 'TBD', ClosedBy: 'auto-completion', ClosedAt: '2020-01-01', StatusBeforeClosure: 'TBD' },
      { creating: true }
    );
    expect(info).toEqual({ Status: 'TBD' });
  });

  test.each(['Confirmed', 'Rescheduling', 'TBD'])('updating to %s reopens the schedule and clears the fields', (Status) => {
    const info = applyClosureFields({ Status, ClosedBy: 'staff' }, { creating: false });
    expect(info).toEqual({ Status, ClosedBy: null, ClosedAt: null, StatusBeforeClosure: null });
  });

  test.each(['Cancelled', 'No Show'])('updating to %s clears obsolete rejection metadata', (Status) => {
    const info = applyClosureFields({ Status, ClosedBy: 'staff' }, { creating: false });
    expect(info).toEqual({ Status, ClosedBy: null, ClosedAt: null, StatusBeforeClosure: null });
  });
});
