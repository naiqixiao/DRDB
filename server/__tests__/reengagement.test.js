jest.mock('../api/models/DRDB', () => ({
  sequelize: { transaction: jest.fn(async (_options, fn) => fn('tx')) },
  systemSetting: { findOne: jest.fn() },
  conversations: { findAll: jest.fn() },
  personnel: { findByPk: jest.fn() },
  study: { findByPk: jest.fn() },
  child: { findByPk: jest.fn(), findAll: jest.fn() },
  lab: { findByPk: jest.fn() },
  appointment: { count: jest.fn(), findAll: jest.fn(), create: jest.fn(), update: jest.fn(), destroy: jest.fn() },
  reengagementException: { findOne: jest.fn(), findAll: jest.fn(), findByPk: jest.fn(), create: jest.fn(), update: jest.fn() },
  schedule: { findByPk: jest.fn(), create: jest.fn(), update: jest.fn(), findAll: jest.fn() },
  family: { update: jest.fn() },
  experimenterAssignment: { bulkCreate: jest.fn(), destroy: jest.fn() },
  experimenterAssignment_2nd: { bulkCreate: jest.fn(), destroy: jest.fn() },
  studyAgeGroup: {},
}));
jest.mock('../api/services/googleCalendarService', () => ({}));

const moment = require('moment');
const model = require('../api/models/DRDB');
const service = require('../api/services/reengagementService');
const scheduleService = require('../api/services/scheduleService');

const approver = { id: 9, Role: 'PI', FK_Lab: 1 };
const ra = { id: 10, Role: 'RA', FK_Lab: 1 };
const DAY = 24 * 3600 * 1000;

// A study every child below satisfies unless a test changes it.
const openStudy = (overrides = {}) => ({
  id: 5, FK_Lab: 1, StudyType: 'In person', AgeGroups: [], Prerequisites: [], Exclusions: [],
  ASDParticipant: 'Include', HearingLossParticipant: 'Include', VisionLossParticipant: 'Include',
  PrematureParticipant: 'Include', IllParticipant: 'Include', ...overrides,
});
const eligibleChild = (overrides = {}) => ({
  id: 3, FK_Family: 30, DoB: moment().subtract(300, 'days').toDate(), ASD: 0, HearingLoss: 0, VisionLoss: 0, PrematureBirth: 0, Illness: 0,
  Family: { id: 30, NoMoreContact: 0, NextContactDate: null, OnlineStudyOnly: 0, AutismHistory: 0 },
  ...overrides,
});
const earlierAppointment = { id: 40, FK_Child: 3, FK_Study: 5, Schedule: { Status: 'Rejected', Completed: 1 } };

beforeEach(() => {
  jest.clearAllMocks();
  model.systemSetting.findOne.mockResolvedValue(null);
  model.conversations.findAll.mockResolvedValue([]);
  model.schedule.findAll.mockResolvedValue([]);
  model.study.findByPk.mockResolvedValue(openStudy());
  model.personnel.findByPk.mockResolvedValue(ra);
  model.lab.findByPk.mockResolvedValue({ id: 1 });
  model.child.findAll.mockResolvedValue([{ id: 3 }]);
  model.child.findByPk.mockResolvedValue(eligibleChild());
  model.appointment.findAll.mockResolvedValue([earlierAppointment]);
  model.reengagementException.findOne.mockResolvedValue(null);
  model.reengagementException.create.mockImplementation(async (values) => ({ id: 77, ...values }));
  model.reengagementException.update.mockResolvedValue([1]);
});

describe('getRequester', () => {
  test.each([
    ['retired', { Retired: 1, Active: 1, FK_Lab: 1 }],
    ['inactive', { Retired: 0, Active: 0, FK_Lab: 1 }],
    ['without a lab', { Retired: 0, Active: 1, FK_Lab: null }],
  ])('refuses a person who is %s', async (_, person) => {
    model.personnel.findByPk.mockResolvedValue({ id: 1, Role: 'Admin', ...person });
    expect(await service.getRequester(1)).toBeNull();
  });

  test('accepts an active lab member', async () => {
    model.personnel.findByPk.mockResolvedValue({ id: 1, Role: 'RA', Retired: 0, Active: 1, FK_Lab: 2 });
    expect(await service.getRequester(1)).toMatchObject({ id: 1, FK_Lab: 2 });
  });
});

describe('createException', () => {
  const input = { childId: 3, studyId: 5, rationale: '  Family asked to be contacted again  ' };

  test('creates an exception with a trimmed reason and a 30-day default expiry', async () => {
    const before = Date.now();
    const { exception, created } = await service.createException(input, approver);

    expect(created).toBe(true);
    const values = model.reengagementException.create.mock.calls[0][0];
    expect(values).toMatchObject({ FK_Child: 3, FK_Study: 5, Rationale: 'Family asked to be contacted again', CreatedBy: 9 });
    const days = (values.ExpiresAt.getTime() - before) / DAY;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(exception.id).toBe(77);
  });

  test('returns the existing active exception instead of creating another', async () => {
    model.reengagementException.findOne.mockResolvedValue({ id: 12 });
    const result = await service.createException(input, approver);

    expect(result).toEqual({ exception: { id: 12 }, created: false });
    expect(model.reengagementException.create).not.toHaveBeenCalled();
    const { where } = model.reengagementException.findOne.mock.calls[0][0];
    expect(where).toMatchObject({ FK_Child: 3, FK_Study: 5, RevokedAt: null, FK_Appointment_Used: null });
  });

  test('only an Admin, PI or Lab manager may grant one', async () => {
    await expect(service.createException(input, ra)).rejects.toMatchObject({ status: 403 });
  });

  test('a reason is required', async () => {
    await expect(service.createException({ ...input, rationale: '   ' }, approver)).rejects.toMatchObject({ status: 400 });
  });

  test("another lab's study looks absent", async () => {
    model.study.findByPk.mockResolvedValue({ id: 5, FK_Lab: 2 });
    await expect(service.createException(input, approver)).rejects.toMatchObject({ status: 404 });
    expect(model.reengagementException.create).not.toHaveBeenCalled();
  });

  test('is refused when the child has no earlier appointment for the study', async () => {
    model.appointment.findAll.mockResolvedValue([{ ...earlierAppointment, FK_Study: 6 }]);
    await expect(service.createException(input, approver)).rejects.toMatchObject({ status: 400 });
  });

  test.each([
    ['now outside the age range', () => model.study.findByPk.mockResolvedValue(openStudy({ AgeGroups: [{ MinAge: 1, MaxAge: 2 }] })), /outside every age group/],
    ['missing a date of birth', () => model.child.findByPk.mockResolvedValue(eligibleChild({ DoB: null })), /no date of birth/],
    ['in a family that asked not to be contacted', () => model.child.findByPk.mockResolvedValue(eligibleChild({ Family: { NoMoreContact: 1 } })), /not to be contacted/],
    ['not yet due for contact', () => model.child.findByPk.mockResolvedValue(eligibleChild({ Family: { NextContactDate: moment().add(5, 'days').toDate() } })), /Next contact date/],
    ['in an online-only family, for an in-person study', () => model.child.findByPk.mockResolvedValue(eligibleChild({ Family: { OnlineStudyOnly: 1 } })), /online studies/],
    ['excluded by the ASD criterion', () => model.study.findByPk.mockResolvedValue(openStudy({ ASDParticipant: 'Exclude' })) && model.child.findByPk.mockResolvedValue(eligibleChild({ ASD: 1 })), /ASD criterion/],
    ['missing a prerequisite study', () => model.study.findByPk.mockResolvedValue(openStudy({ Prerequisites: [{ id: 9 }] })), /Participation rules/],
  ])('is refused for a child who is %s', async (_, arrange, message) => {
    arrange();
    const error = await service.createException(input, approver).catch((e) => e);
    expect(error).toMatchObject({ status: 409 });
    expect(error.message).toMatch(message);
    expect(model.reengagementException.create).not.toHaveBeenCalled();
  });

  test.each([
    ['in the past', moment().subtract(1, 'day').toISOString()],
    ['more than a year away', moment().add(400, 'days').toISOString()],
    ['not a date', 'soon'],
  ])('rejects an expiry %s', async (_, expiresAt) => {
    await expect(service.createException({ ...input, expiresAt }, approver)).rejects.toMatchObject({ status: 400 });
  });
});

describe('revokeException', () => {
  const stored = (overrides = {}) => ({ id: 12, Study: { FK_Lab: 1 }, RevokedAt: null, FK_Appointment_Used: null, ...overrides });

  test('records who revoked it and when', async () => {
    model.reengagementException.findByPk.mockResolvedValueOnce(stored()).mockResolvedValueOnce({ id: 12, RevokedBy: 9 });
    expect(await service.revokeException(12, approver)).toEqual({ exception: { id: 12, RevokedBy: 9 }, revoked: true });

    const [values, { where }] = model.reengagementException.update.mock.calls[0];
    expect(values).toEqual({ RevokedBy: 9, RevokedAt: expect.any(Date) });
    expect(where).toEqual({ id: 12, RevokedAt: null, FK_Appointment_Used: null });
  });

  test('revoking twice is harmless', async () => {
    const already = stored({ RevokedAt: new Date() });
    model.reengagementException.findByPk.mockResolvedValue(already);
    // Reported as not revoked now, so no second log entry is written.
    expect(await service.revokeException(12, approver)).toEqual({ exception: already, revoked: false });
    expect(model.reengagementException.update).not.toHaveBeenCalled();
  });

  test('a used exception cannot be revoked', async () => {
    model.reengagementException.findByPk.mockResolvedValue(stored({ FK_Appointment_Used: 501 }));
    await expect(service.revokeException(12, approver)).rejects.toMatchObject({ status: 409 });
  });

  test("another lab's exception looks absent", async () => {
    model.reengagementException.findByPk.mockResolvedValue(stored({ Study: { FK_Lab: 2 } }));
    await expect(service.revokeException(12, approver)).rejects.toMatchObject({ status: 404 });
  });

  test('any active lab member may revoke', async () => {
    model.reengagementException.findByPk.mockResolvedValueOnce(stored()).mockResolvedValueOnce({ id: 12, RevokedBy: 10 });
    await service.revokeException(12, ra);
    expect(model.reengagementException.update.mock.calls[0][0]).toEqual({ RevokedBy: 10, RevokedAt: expect.any(Date) });
  });

  test('someone who is not an active lab member cannot revoke', async () => {
    await expect(service.revokeException(12, null)).rejects.toMatchObject({ status: 403 });
  });
});

describe('claimExceptionsForNewAppointments', () => {
  test('a child with no earlier appointment for the study needs nothing', async () => {
    model.appointment.findAll.mockResolvedValue([]);
    expect(await service.claimExceptionsForNewAppointments([{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id })).toEqual([]);
    expect(model.reengagementException.findOne).not.toHaveBeenCalled();
  });

  test('an earlier appointment without an active exception is refused', async () => {
    await expect(service.claimExceptionsForNewAppointments([{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id }))
      .rejects.toMatchObject({ status: 409 });
  });

  test('an earlier appointment with an active exception is claimed', async () => {
    model.reengagementException.findOne.mockResolvedValue({ id: 12 });
    const claims = await service.claimExceptionsForNewAppointments([{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id });

    expect(claims).toEqual([{ childId: 3, studyId: 5, exceptionId: 12 }]);
    expect(model.reengagementException.findOne.mock.calls[0][0].transaction).toBe('tx');
  });

  test('an exception for one study does not cover another', async () => {
    model.appointment.findAll.mockResolvedValue([earlierAppointment, { ...earlierAppointment, id: 41, FK_Study: 6 }]);
    model.reengagementException.findOne.mockImplementation(async ({ where }) => (where.FK_Study === 5 ? { id: 12 } : null));
    await expect(service.claimExceptionsForNewAppointments(
      [{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }, { FK_Child: 3, FK_Study: 6 }], { transaction: 'tx', requesterId: ra.id }
    )).rejects.toMatchObject({ status: 409 });
  });

  test('rejects booking for a study outside the authenticated researcher’s lab', async () => {
    model.personnel.findByPk.mockResolvedValue({ ...ra, FK_Lab: 2 });
    model.reengagementException.findOne.mockResolvedValue({ id: 12 });
    await expect(service.claimExceptionsForNewAppointments(
      [{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id },
    )).rejects.toMatchObject({ status: 404 });
  });

  test.each([
    ['the family opts out', () => model.child.findByPk.mockResolvedValue(eligibleChild({ Family: { NoMoreContact: 1 } }))],
    ['the study closes', () => model.study.findByPk.mockResolvedValue(openStudy({ Completed: 1 }))],
    ['the prior appointment reopens', () => model.appointment.findAll.mockResolvedValue([
      { ...earlierAppointment, Schedule: { Status: 'TBD', Completed: 0 } },
    ])],
  ])('rechecks authorization when %s after approval', async (_, arrange) => {
    arrange();
    model.reengagementException.findOne.mockResolvedValue({ id: 12 });
    await expect(service.claimExceptionsForNewAppointments(
      [{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id },
    )).rejects.toMatchObject({ status: 409 });
  });

  test('one record cannot authorize two copies of the same appointment in a batch', async () => {
    await expect(service.claimExceptionsForNewAppointments([earlierAppointment, earlierAppointment]))
      .rejects.toMatchObject({ status: 409 });
    expect(model.reengagementException.findOne).not.toHaveBeenCalled();
  });

  test('appointments being replaced do not count as earlier ones', async () => {
    await expect(service.claimExceptionsForNewAppointments([{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }], {
      transaction: 'tx', requesterId: ra.id, excludeAppointmentIds: [40],
    })).resolves.toEqual([]);
    expect(model.reengagementException.findOne).not.toHaveBeenCalled();
  });
});

describe('markExceptionsUsed', () => {
  const claims = [{ childId: 3, studyId: 5, exceptionId: 12 }];

  test('links the exception to the new appointment, only while still active', async () => {
    await service.markExceptionsUsed(claims, [{ id: 501, FK_Child: 3, FK_Study: 5 }], { transaction: 'tx', requesterId: ra.id });

    const [values, options] = model.reengagementException.update.mock.calls[0];
    expect(values).toEqual({ FK_Appointment_Used: 501, UsedAt: expect.any(Date) });
    expect(options.where).toMatchObject({ id: 12, RevokedAt: null, FK_Appointment_Used: null });
    expect(options.transaction).toBe('tx');
  });

  test('retires overlapping authorizations once the new appointment is linked', async () => {
    await service.markExceptionsUsed(claims, [{ id: 501, FK_Child: 3, FK_Study: 5 }], { transaction: 'tx' });
    expect(model.reengagementException.update).toHaveBeenNthCalledWith(2,
      { RevokedAt: expect.any(Date) },
      expect.objectContaining({ transaction: 'tx', where: expect.objectContaining({ FK_Child: 3, FK_Study: 5 }) }),
    );
  });

  test('fails if the exception was revoked or used meanwhile', async () => {
    model.reengagementException.update.mockResolvedValue([0]);
    await expect(service.markExceptionsUsed(claims, [{ id: 501, FK_Child: 3, FK_Study: 5 }], {}))
      .rejects.toMatchObject({ status: 409 });
  });
});

describe('listCandidates', () => {
  const schedule = (overrides) => ({
    id: 1, Status: 'Rejected', Completed: 1, AppointmentTime: null,
    createdAt: '2026-01-01', updatedAt: '2026-01-20', ClosedBy: null, ClosedAt: null, StatusBeforeClosure: null,
    ...overrides,
  });
  const family = { id: 30, NamePrimary: 'Parent', NextContactDate: null, NoMoreContact: 0, OnlineStudyOnly: 0 };
  const appointment = (childId, sched, child = {}) => ({
    FK_Child: childId, Schedule: sched,
    Child: { id: childId, Name: `Child ${childId}`, DoB: null, Age: 300, Family: family, ...child },
  });

  beforeEach(() => {
    model.reengagementException.findAll.mockResolvedValue([]);
  });

  test('lists closed, non-participating children with their derived outcome', async () => {
    model.appointment.findAll.mockResolvedValue([
      appointment(1, schedule({ ClosedBy: 'auto-completion', StatusBeforeClosure: 'TBD', ClosedAt: '2026-02-01' })),
      appointment(2, schedule({ ClosedBy: 'staff', ClosedAt: '2026-01-15' })),
      appointment(3, schedule({ Status: 'TBD', Completed: 0 })),            // still open
      appointment(4, schedule({ Status: 'Confirmed', Completed: 1 })),      // took part
    ]);

    model.conversations.findAll.mockResolvedValue([{ FK_Family: 30, count: '4', lastContact: '2026-01-28' }]);
    model.schedule.findAll.mockResolvedValue([{ FK_Family: 30, count: '2' }]);
    const { candidates, pagination } = await service.listCandidates({ studyId: 5 }, ra);
    expect(candidates[0].contactHistory).toEqual({ contactCount: 4, noResponseCount: 2, lastContact: '2026-01-28' });

    expect(candidates.map((row) => [row.child.id, row.outcome])).toEqual([[1, 'no-response'], [2, 'declined']]);
    expect(pagination).toMatchObject({ total: 2, hasMore: false });
  });

  test('uses the latest schedule when a child has several', async () => {
    model.appointment.findAll.mockResolvedValue([
      appointment(1, schedule({ id: 1, createdAt: '2025-01-01', ClosedBy: 'staff' })),
      appointment(1, schedule({ id: 2, createdAt: '2026-01-01', ClosedBy: 'auto-completion', StatusBeforeClosure: 'TBD' })),
    ]);
    const { candidates } = await service.listCandidates({ studyId: 5 }, ra);
    expect(candidates[0]).toMatchObject({ outcome: 'no-response', lastSchedule: { id: 2 } });
  });

  test('filters by outcome and paginates', async () => {
    model.appointment.findAll.mockResolvedValue([1, 2, 3].map((id) =>
      appointment(id, schedule({ ClosedBy: 'auto-completion', StatusBeforeClosure: 'TBD', ClosedAt: `2026-02-0${id}` }))));

    const { candidates, pagination } = await service.listCandidates({ studyId: 5, outcome: 'no-response', limit: 2, offset: 0 }, ra);
    expect(candidates.map((row) => row.child.id)).toEqual([3, 2]);
    expect(pagination).toEqual({ limit: 2, offset: 0, total: 3, hasMore: true });

    const declined = await service.listCandidates({ studyId: 5, outcome: 'declined' }, ra);
    expect(declined.candidates).toEqual([]);
  });

  test('shows the active exception and remaining blockers', async () => {
    model.study.findByPk.mockResolvedValue(openStudy({ AgeGroups: [{ MinAge: 1, MaxAge: 2 }] }));
    model.appointment.findAll.mockResolvedValue([
      appointment(1, schedule({ ClosedBy: 'staff' }), {
        DoB: moment().subtract(3, 'years').toDate(),
        Family: { ...family, NoMoreContact: 1, OnlineStudyOnly: 1, NextContactDate: moment().add(10, 'days').toDate() },
      }),
    ]);
    model.reengagementException.findAll.mockResolvedValue([{ id: 12, FK_Child: 1, ExpiresAt: '2027-01-01', Rationale: 'Asked again' }]);

    const [row] = (await service.listCandidates({ studyId: 5 }, ra)).candidates;
    expect(row.activeException).toEqual({ id: 12, ExpiresAt: '2027-01-01', Rationale: 'Asked again' });
    expect(row.blockers).toEqual([
      'Family asked not to be contacted',
      expect.stringMatching(/^Next contact date is \d{4}-\d{2}-\d{2}$/),
      'Family only accepts online studies',
      expect.stringMatching(/^Age .* mo is outside every age group$/),
    ]);
  });

  test("another lab's study looks absent", async () => {
    model.study.findByPk.mockResolvedValue({ id: 5, FK_Lab: 2 });
    await expect(service.listCandidates({ studyId: 5 }, ra)).rejects.toMatchObject({ status: 404 });
  });

  test('rejects an unknown outcome filter', async () => {
    await expect(service.listCandidates({ studyId: 5, outcome: 'maybe' }, ra)).rejects.toMatchObject({ status: 400 });
  });
});

describe('schedule creation enforces exceptions', () => {
  const newSchedule = (appointments) => ({
    Status: 'TBD', FK_Family: 30, AppointmentTime: '2027-01-15T10:00:00', Appointments: appointments,
  });

  beforeEach(() => {
    model.schedule.create.mockImplementation(async (info) => ({
      id: 1,
      Appointments: info.Appointments.map((app, i) => ({ id: 600 + i, ...app })),
      get: () => ({ id: 1 }),
    }));
  });

  test('a previously invited child without an exception is refused and nothing is created', async () => {
    await expect(scheduleService.createSchedule(newSchedule([{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }]), null, 1, 'America/Toronto', ra.id))
      .rejects.toMatchObject({ status: 409 });
    expect(model.schedule.create).not.toHaveBeenCalled();
  });

  test('with an active exception the schedule is created and the exception used', async () => {
    model.reengagementException.findOne.mockResolvedValue({ id: 12 });
    await scheduleService.createSchedule(newSchedule([{ FK_Child: 3, FK_Study: 5, FK_Family: 30 }]), null, 1, 'America/Toronto', ra.id);

    expect(model.schedule.create.mock.calls[0][1].transaction).toBe('tx');
    expect(model.reengagementException.update).toHaveBeenCalledWith(
      { FK_Appointment_Used: 600, UsedAt: expect.any(Date) },
      expect.objectContaining({ transaction: 'tx' })
    );
  });

  test('rescheduling moves an existing appointment without needing an exception', async () => {
    model.appointment.findAll.mockResolvedValue([{
      id: 40, FK_Child: 3, FK_Study: 5, FK_Family: 30, FK_Schedule: 8, Schedule: { Status: 'TBD', Completed: 0 },
    }]);
    await scheduleService.createSchedule(
      newSchedule([{ id: 40, FK_Schedule: 8, FK_Child: 3, FK_Study: 5 }]), null, 1, 'America/Toronto', ra.id
    );

    expect(model.reengagementException.findOne).not.toHaveBeenCalled();
    expect(model.appointment.update).toHaveBeenCalledWith({ FK_Schedule: 1 },
      { where: { id: 40 }, transaction: 'tx' });
    expect(model.appointment.destroy).not.toHaveBeenCalled();
  });

  test('rejects moving a closed invitation as a reschedule', async () => {
    model.appointment.findAll.mockResolvedValue([{
      id: 40, FK_Child: 3, FK_Study: 5, FK_Family: 30, FK_Schedule: 8, Schedule: { Status: 'Rejected', Completed: 1 },
    }]);
    await expect(scheduleService.createSchedule(
      newSchedule([{ id: 40, FK_Schedule: 8, FK_Child: 3, FK_Study: 5 }]), null, 1, 'America/Toronto', ra.id,
    )).rejects.toMatchObject({ status: 409 });
    expect(model.schedule.create).not.toHaveBeenCalled();
  });
});

describe('lab re-engagement policy', () => {
  const direct = { childId: 3, studyId: 5, direct: true };

  test('allows eligible researchers to recruit directly with the default policy', async () => {
    await expect(service.createException(direct, ra)).resolves.toMatchObject({
      created: true, exception: { DirectRecruitment: true, CreatedBy: ra.id },
    });
  });

  test('requires approval when enabled for the lab', async () => {
    model.systemSetting.findOne.mockResolvedValue({ SettingKey: 'LabReengagementApproval_1', SettingValue: 'true' });
    await expect(service.createException(direct, ra)).rejects.toMatchObject({ status: 403 });
    await expect(service.createException({ ...direct, direct: false, rationale: 'Family requested a follow-up' }, approver))
      .resolves.toMatchObject({ exception: { DirectRecruitment: false } });
  });

  test('direct recruitment still respects contact preferences', async () => {
    const child = eligibleChild();
    child.Family.NoMoreContact = 1;
    model.child.findByPk.mockResolvedValue(child);
    await expect(service.createException(direct, ra)).rejects.toMatchObject({ status: 409 });
    expect(model.reengagementException.create).not.toHaveBeenCalled();
  });

  test('an unused direct recruitment record cannot satisfy a newly enabled approval policy', async () => {
    model.reengagementException.findOne.mockResolvedValue({ id: 10, DirectRecruitment: true });
    await expect(service.claimExceptionsForNewAppointments([{ ...earlierAppointment, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id })).resolves.toEqual([
      { childId: 3, studyId: 5, exceptionId: 10 },
    ]);
    model.systemSetting.findOne.mockResolvedValue({ SettingKey: 'LabReengagementApproval_1', SettingValue: 'true' });
    await expect(service.claimExceptionsForNewAppointments([{ ...earlierAppointment, FK_Family: 30 }], { transaction: 'tx', requesterId: ra.id })).rejects.toMatchObject({ status: 409 });
  });
});
