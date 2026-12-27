'use strict';

// The service is exercised entirely through injected dependencies; the real
// DRDB module (and its database) must never load in these tests.
jest.mock('../../models/DRDB', () => ({}));

const { Op } = require('sequelize');
const Sequelize = require('sequelize');
const db = new Sequelize('test', 'test', 'test', { dialect: 'mariadb', logging: false });
const smsModels = require('../../models/sms')(db);
const ReminderDeliveryModel = smsModels.reminderDelivery;
const SmsMessageModel = smsModels.smsMessage;

function matches(row, where = {}) {
  return Object.entries(where).every(([key, expected]) => {
    const value = row[key];
    if (expected instanceof Date && value instanceof Date) return value.getTime() === expected.getTime();
    if (expected instanceof Date && value != null) return +new Date(value) === +expected;
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      return Reflect.ownKeys(expected).every(op => {
        const operand = expected[op];
        if (op === Op.gt) return value > operand;
        if (op === Op.gte) return value >= operand;
        if (op === Op.lt) return value < operand;
        if (op === Op.lte) return value <= operand;
        if (op === Op.ne) return value !== operand;
        if (op === Op.in) return operand.includes(value);
        if (op === Op.notIn) return !operand.includes(value);
        return false;
      });
    }
    return value === expected;
  });
}

function makeTable(Model, { uniqueFields = [] } = {}) {
  const rows = [];
  let nextId = 1;
  const uniqueError = () => Object.assign(new Error('duplicate'), { name: 'SequelizeUniqueConstraintError' });
  const table = {
    rows,
    async findOne({ where } = {}) { return rows.find(row => matches(row, where)) ?? null; },
    async findAll({ where } = {}) { return rows.filter(row => matches(row, where)); },
    async findByPk(id) { return rows.find(row => row.id === Number(id)) ?? null; },
    async count({ where } = {}) { return rows.filter(row => matches(row, where)).length; },
    async sum() { return 0; },
    async create(values) {
      if (uniqueFields.length && rows.some(row => uniqueFields.every(field =>
        (field === 'appointmentTime' ? +new Date(row[field]) === +new Date(values[field]) : row[field] === values[field])))) {
        throw uniqueError();
      }
      if (Model) {
        const instance = Model.build({ ...values, id: nextId++ });
        // A database row carries NULL for unset columns, not undefined.
        for (const [name, attribute] of Object.entries(Model.rawAttributes)) {
          if (!(name in values) && instance[name] === undefined) instance.set(name, attribute.defaultValue ?? null);
        }
        instance.update = async function (changes) { this.set(changes); return this; };
        instance.save = async function () { return this; };
        rows.push(instance);
        return instance;
      }
      const row = { ...values, id: nextId++ };
      row.update = async function (changes) { Object.assign(this, changes); return this; };
      rows.push(row);
      return row;
    },
    async update(values, { where } = {}) {
      let changed = 0;
      for (const row of rows) {
        if (matches(row, where)) {
          if (typeof row.set === 'function' && Model) row.set(values); else Object.assign(row, values);
          changed += 1;
        }
      }
      return [changed];
    },
  };
  return table;
}

const NOW = new Date('2027-01-13T17:00:00Z');
const VISIT = new Date('2027-01-14T15:00:00.000Z');

function makeSchedule(overrides = {}) {
  const lab = { id: 1, LabName: 'Maple Lab', Email: 'lab@example.org' };
  const study = { id: 10, StudyName: 'Language', ReminderTemplate: '<p>template</p>', StudyType: 'In-Person', FK_Lab: 1, Lab: lab, dataValues: { StudyName: 'Language' } };
  return {
    id: 5, FK_Family: 11, AppointmentTime: VISIT, BookingGeneration: 2, Status: 'Confirmed', Completed: 0,
    Family: { id: 11, NamePrimary: 'Alex Parent', Email: 'family@example.org', PreferredChannel: 'email', TrainingSet: 0, NoMoreContact: 0, CellPhone: '4165550123', SmsPhoneSource: 'CellPhone' },
    Appointments: [{ id: 3, FK_Family: 11, Child: { id: 20, Name: 'Mia', FK_Family: 11 }, Study: study }],
    Personnel: { Name: 'Dr', Role: 'PI' },
    ...overrides,
  };
}

let deliveryTable, smsTable, emailTable, scheduleUpdate, sendLabEmail, sendAdminEmail, sendAutomatedReminder, checkSms, automatedContext, loadedSchedule, manualKinds, service, createLog, scheduleLoader;
const { createReminderDelivery } = require('../communication/reminderDelivery');

function makeService() {
  deliveryTable = makeTable(ReminderDeliveryModel, { uniqueFields: ['labId', 'scheduleId', 'bookingGeneration', 'appointmentTime'] });
  smsTable = makeTable(SmsMessageModel);
  emailTable = makeTable(null);
  scheduleUpdate = jest.fn(async () => [1]);
  sendLabEmail = jest.fn(async () => ({}));
  sendAdminEmail = jest.fn(async () => ({}));
  createLog = jest.fn(async () => {});
  sendAutomatedReminder = jest.fn(async () => ({ state: 'accepted', id: 42 }));
  automatedContext = jest.fn(async () => ({ automated: true }));
  manualKinds = [];
  checkSms = jest.fn(async (args) => {
    const reasons = serviceState.checkSmsReasons?.[args.channel] || [];
    return { eligible: !reasons.length, reasons, phone: '+14165550123', facts: { sender: { id: 1 }, timeZone: 'America/Toronto' } };
  });
  loadedSchedule = undefined;
  scheduleLoader = null;
  service = createReminderDelivery({
    model: {
      systemSetting: { findOne: async ({ where }) => serviceState.settings[where.SettingKey] },
      reminderDelivery: deliveryTable,
      smsMessage: smsTable,
      scheduleEmailMessage: emailTable,
      scheduleEmailThread: {},
      schedule: { update: scheduleUpdate },
      whatsappTemplate: { findOne: jest.fn(async () => null) },
    },
    policy: {
      contactRestrictions: (family) => !family ? ['FAMILY_NOT_FOUND'] : [...(family.TrainingSet ? ['TRAINING_FAMILY'] : []), ...(family.NoMoreContact ? ['NO_CONTACT'] : [])],
      checkSms,
      smsPurpose: jest.fn((type, schedule, opts = {}) => opts.automated ? 'reminders' : 'scheduling'),
    },
    scheduleEmail: { automatedContext, conversationFor: () => ({}) },
    smsSend: { sendAutomatedReminder },
    emailUtil: { sendLabEmail, sendAdminEmail, getLabOAuth2Client: () => ({}) },
    opening: { openingForFamilyReminder: async () => '' },
    templates: {
      buildFamilyReminderBody: (schedule) => ({ from: 'Maple Lab <lab@example.org>', to: 'Alex <family@example.org>', subject: 'Reminder', body: '<p>' + schedule.Family.NamePrimary + '</p>', presentation: { appointments: [] } }),
      buildManualReminderBody: (schedule, timeZone, opts = {}) => { manualKinds.push(opts.kind || 'no-email'); return { to: 'Maple Lab <lab@example.org>', subject: 'manual', body: `body-${opts.kind || 'no-email'}` }; },
    },
    timezone: { getEffectiveTimezone: async () => 'America/Toronto' },
    log: { createLog },
    reminderService: { getReminderScheduleById: async (id) => scheduleLoader ? scheduleLoader(id) : (loadedSchedule ?? makeSchedule({ id })) },
    whatsappTemplates: { analyzeStoredTemplate: () => ({ usable: true }) },
  });
}
const serviceState = { checkSmsReasons: {} };

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.MESSAGE_REMINDERS_ENABLED;
  serviceState.settings = {};
  serviceState.checkSmsReasons = {};
  makeService();
});
afterEach(() => { delete process.env.MESSAGE_REMINDERS_ENABLED; });

const historyRow = (overrides = {}) => ({ id: 1, FK_Schedule: 5, labId: 1, direction: 'out', state: 'sent', sentAt: new Date('2027-01-12T15:00:00Z'), emailType: 'Confirmation', Thread: { bookingGeneration: 2 }, ...overrides });
const smsHistoryRow = (overrides = {}) => ({ id: 1, scheduleId: 5, labId: 1, direction: 'out', type: 'Confirmation', channel: 'sms', state: 'accepted', acceptedAt: new Date('2027-01-12T15:00:00Z'), bookingGeneration: 2, operationKey: 'manual:1:1:abc', ...overrides });

describe('channel choice', () => {
  beforeEach(() => { process.env.MESSAGE_REMINDERS_ENABLED = 'true'; });

  test('current generation beats a newer invitation from a previous generation', async () => {
    emailTable.rows.push(historyRow({ id: 1, sentAt: new Date('2027-01-10T15:00:00Z'), Thread: { bookingGeneration: 2 } }));
    smsTable.rows.push(smsHistoryRow({ id: 2, channel: 'whatsapp', acceptedAt: new Date('2027-01-12T15:00:00Z'), bookingGeneration: 1 }));
    await expect(service.chooseChannel(makeSchedule())).resolves.toBe('email');
  });

  test('the latest current-generation message wins', async () => {
    emailTable.rows.push(historyRow({ id: 1, sentAt: new Date('2027-01-10T15:00:00Z') }));
    smsTable.rows.push(smsHistoryRow({ id: 2, channel: 'whatsapp', acceptedAt: new Date('2027-01-11T15:00:00Z') }));
    await expect(service.chooseChannel(makeSchedule())).resolves.toBe('whatsapp');
    smsTable.rows.push(smsHistoryRow({ id: 3, channel: 'sms', acceptedAt: new Date('2027-01-12T15:00:00Z') }));
    await expect(service.chooseChannel(makeSchedule())).resolves.toBe('text');
  });

  test('falls back to the family preference, then to email', async () => {
    await expect(service.chooseChannel(makeSchedule({ Family: { ...makeSchedule().Family, PreferredChannel: 'whatsapp' } }))).resolves.toBe('whatsapp');
    await expect(service.chooseChannel(makeSchedule({ Family: { ...makeSchedule().Family, PreferredChannel: 'nonsense' } }))).resolves.toBe('email');
    await expect(service.chooseChannel(makeSchedule())).resolves.toBe('email');
  });

  test('an Online visit uses email when email is usable, but not when no study has a template', async () => {
    const online = makeSchedule();
    online.Appointments[0].Study.StudyType = 'Online';
    smsTable.rows.push(smsHistoryRow({ channel: 'sms' }));
    await expect(service.chooseChannel(online)).resolves.toBe('email');
    const noTemplate = makeSchedule();
    noTemplate.Appointments[0].Study.StudyType = 'Online';
    noTemplate.Appointments[0].Study.ReminderTemplate = null;
    await expect(service.chooseChannel(noTemplate)).resolves.toBe('text');
  });
});

describe('candidates', () => {
  test('with the switch off everything goes by email or staff notice', async () => {
    await expect(service.buildCandidates(makeSchedule(), 'text', NOW)).resolves.toEqual(['email', 'staff-notice']);
    expect(checkSms).not.toHaveBeenCalled();
  });

  test('chosen, then email, then the other message channel, then staff notice', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    await expect(service.buildCandidates(makeSchedule(), 'text', NOW)).resolves.toEqual(['text', 'email', 'whatsapp', 'staff-notice']);
  });

  test('with no usable email the other message channels follow the chosen one', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    const schedule = makeSchedule();
    schedule.Family.Email = null;
    await expect(service.buildCandidates(schedule, 'text', NOW)).resolves.toEqual(['text', 'whatsapp', 'staff-notice']);
  });

  test('an unusable chosen channel is skipped for the next candidate', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    serviceState.checkSmsReasons = { sms: ['QUIET_HOURS'] };
    await expect(service.buildCandidates(makeSchedule(), 'text', NOW)).resolves.toEqual(['email', 'whatsapp', 'staff-notice']);
  });

  test('an email-first reminder without a ReminderTemplate means no reminder and no notice', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    const schedule = makeSchedule();
    schedule.Appointments[0].Study.ReminderTemplate = null;
    await expect(service.buildCandidates(schedule, 'email', NOW)).resolves.toEqual([]);
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAdminEmail).not.toHaveBeenCalled();
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
  });
});

describe('shared checks', () => {
  test.each([
    ['NoMoreContact', (s) => { s.Family.NoMoreContact = 1; }],
    ['training family', (s) => { s.Family.TrainingSet = 1; }],
    ['child ownership mismatch', (s) => { s.Appointments[0].Child.FK_Family = 99; }],
    ['past visit', (s) => { s.AppointmentTime = new Date('2027-01-13T16:00:00Z'); }],
    ['completed visit', (s) => { s.Completed = 1; }],
    ['unconfirmed visit', (s) => { s.Status = 'TBD'; }],
  ])('%s stops everything, including email and staff notice', async (_, mutate) => {
    const schedule = makeSchedule();
    mutate(schedule);
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAdminEmail).not.toHaveBeenCalled();
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
  });

  test('a staff Reminder text already sent or unsettled stops the automatic reminder', async () => {
    for (const state of ['accepted', 'pending', 'uncertain']) {
      smsTable.rows.length = 0;
      smsTable.rows.push(smsHistoryRow({ type: 'Reminder', state, operationKey: 'manual:1:1:staff' }));
      await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'skipped', reason: 'staff-reminder' });
      expect(sendLabEmail).not.toHaveBeenCalled();
    }
  });

  test('an automated Reminder text does not block its own retry', async () => {
    smsTable.rows.push(smsHistoryRow({ type: 'Reminder', state: 'accepted', operationKey: 'reminder:9:text' }));
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });
});

describe('reservation', () => {
  test('two overlapping runs send once', async () => {
    let release;
    sendLabEmail.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = service.deliverReminder(makeSchedule(), NOW);
    const second = service.deliverReminder(makeSchedule(), NOW);
    while (!release) await new Promise(resolve => setImmediate(resolve));
    release();
    await Promise.all([first, second]);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(deliveryTable.rows).toHaveLength(1);
  });

  test('a crash after reservation is continued on the stored channel', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    const seeded = await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'reserved', reservedAt: new Date(NOW - 11 * 60000) });
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
    expect(sendAutomatedReminder).toHaveBeenCalledTimes(1);
    expect(sendAutomatedReminder).toHaveBeenCalledWith(expect.objectContaining({ deliveryId: seeded.id, channel: 'sms' }));
  });

  test('a fresh reservation belongs to the other run', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'reserved', reservedAt: new Date(NOW - 60000) });
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'skipped', reason: 'reserved' });
    expect(sendLabEmail).not.toHaveBeenCalled();
  });

  test('a failed delivery with nothing handed over is retried', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'failed', reservedAt: NOW });
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });

  test('a failed delivery that handed something over is not retried as a primary', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', smsMessageId: 42, reservedAt: NOW });
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
  });
});

describe('dispatch and fallback', () => {
  test('with the switch off, a family with email gets the same email as before', async () => {
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'accepted' });
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
    expect(scheduleUpdate).toHaveBeenCalledWith({ Reminded: 1 }, expect.objectContaining({ silent: true }));
  });

  test('a pre-dispatch refusal moves to the next candidate', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    sendAutomatedReminder.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'SMS_NOT_ALLOWED', preDispatch: true }));
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'accepted' });
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });

  test('provider refusal falls back to email and sets Reminded', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    loadedSchedule = makeSchedule();
    sendAutomatedReminder.mockResolvedValueOnce({ state: 'failed', id: 42 });
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'fallback', fallback: 'completed' });
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    const row = deliveryTable.rows[0];
    expect(row.fallbackChannel).toBe('email');
    expect(row.state).toBe('completed');
  });

  test('provider refusal with no usable email falls back to a staff notice', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    loadedSchedule = (() => { const s = makeSchedule(); s.Family.Email = null; return s; })();
    sendAutomatedReminder.mockResolvedValueOnce({ state: 'failed', id: 42 });
    const schedule = makeSchedule();
    schedule.Family.Email = null;
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'fallback', fallback: 'completed' });
    expect(sendAdminEmail).toHaveBeenCalledTimes(1);
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(manualKinds).toEqual(['message-failed']);
  });

  test('an uncertain message is never resent and never falls back', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    sendAutomatedReminder.mockResolvedValueOnce({ state: 'uncertain', id: 42 });
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'uncertain' });
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAdminEmail).not.toHaveBeenCalled();
    expect(deliveryTable.rows[0].state).toBe('uncertain');
  });

  test('a moved or cancelled visit before a fallback is skipped', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    // The first reload (after reservation) still sees the visit; the
    // fallback reload sees it cancelled.
    const seen = [];
    scheduleLoader = () => { seen.push(1); return seen.length === 1 ? makeSchedule() : makeSchedule({ Status: 'Cancelled' }); };
    sendAutomatedReminder.mockResolvedValueOnce({ state: 'failed', id: 42 });
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'fallback', fallback: 'skipped' });
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAdminEmail).not.toHaveBeenCalled();
    expect(deliveryTable.rows[0].state).toBe('skipped');
  });

  test('a staff notice is sent once per booking', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    sendAutomatedReminder.mockRejectedValue(Object.assign(new Error('no'), { code: 'SMS_NOT_ALLOWED', preDispatch: true }));
    const schedule = makeSchedule();
    schedule.Family.Email = null;
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'completed' });
    await expect(service.deliverReminder(schedule, NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendAdminEmail).toHaveBeenCalledTimes(1);
  });

  test('one failing family does not stop the next, then an AggregateError is thrown', async () => {
    sendLabEmail.mockRejectedValueOnce(Object.assign(new Error('boom'), {}));
    const first = makeSchedule();
    const second = makeSchedule({ id: 6 });
    await expect(service.processFamilyReminders([first, second])).rejects.toBeInstanceOf(AggregateError);
    expect(sendLabEmail).toHaveBeenCalledTimes(2);
    expect(deliveryTable.rows.map(row => row.state).sort()).toEqual(['accepted', 'failed']);
  });
});

describe('follow-up', () => {
  test('a delivered message completes the delivery', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'accepted', smsMessageId: 42, reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'delivered' });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows[0].state).toBe('completed');
  });

  test('an undelivered message later triggers the email fallback', async () => {
    loadedSchedule = makeSchedule();
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'accepted', smsMessageId: 42, reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'undelivered' });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(deliveryTable.rows[0].fallbackChannel).toBe('email');
  });

  test('uncertain settled as sent becomes accepted and sets Reminded', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'uncertain', smsMessageId: 42, reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'sent' });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows[0].state).toBe('accepted');
    expect(scheduleUpdate).toHaveBeenCalled();
  });

  test('uncertain settled as failed triggers the fallback', async () => {
    loadedSchedule = makeSchedule();
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'uncertain', smsMessageId: 42, reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'failed' });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });

  test('uncertain email resolves from the schedule email message', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'uncertain', reservedAt: NOW });
    emailTable.rows.push({ id: 7, operationKey: 'reminder:5:1:2:appointment', state: 'sent' });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows[0].state).toBe('accepted');
  });

  test('a claimed fallback interrupted by a crash is finished by the follow-up', async () => {
    loadedSchedule = makeSchedule();
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', smsMessageId: 42, fallbackChannel: 'email', fallbackReason: 'provider-refusal', reservedAt: new Date(NOW - 11 * 60000) });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(deliveryTable.rows[0].state).toBe('completed');
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });

  test('follow-up runs do not overlap', async () => {
    const first = service.reminderFollowUp(NOW);
    const second = service.reminderFollowUp(NOW);
    expect(second).toBe(first);
    await first;
  });

  test('one failing row does not stop the others', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'accepted', smsMessageId: 1, reservedAt: NOW });
    await deliveryTable.create({ labId: 1, scheduleId: 6, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'accepted', smsMessageId: 2, reservedAt: NOW });
    smsTable.rows.push({ id: 1, state: 'undelivered' });
    smsTable.rows.push({ id: 2, state: 'delivered' });
    loadedSchedule = makeSchedule({ id: 5 });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await service.reminderFollowUp(NOW);
    warn.mockRestore();
    expect(deliveryTable.rows.find(row => row.scheduleId === 6).state).toBe('completed');
  });
});

describe('round 2 fixes', () => {
  test('(1) follow-up marks a moved visit skipped and never creates a new row', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'reserved', reservedAt: new Date(NOW - 11 * 60000) });
    scheduleLoader = () => makeSchedule({ AppointmentTime: new Date('2027-01-28T15:00:00.000Z') });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows).toHaveLength(1);
    expect(deliveryTable.rows[0].state).toBe('skipped');
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
    expect(sendLabEmail).not.toHaveBeenCalled();
  });

  test('(1) follow-up marks a re-booked generation skipped', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'accepted', reservedAt: NOW });
    scheduleLoader = () => makeSchedule({ BookingGeneration: 3 });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows[0].state).toBe('skipped');
  });

  test('(2) a fresh fallback claim is not finished by the follow-up; a stale one is, once', async () => {
    loadedSchedule = makeSchedule();
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', smsMessageId: 42, fallbackChannel: 'email', fallbackReason: 'provider-refusal', reservedAt: NOW });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).not.toHaveBeenCalled();
    await service.reminderFollowUp(new Date(+NOW + 11 * 60000));
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(deliveryTable.rows[0].state).toBe('completed');
  });

  test('(2) a second fallbackFor claim is refused without sending again', async () => {
    loadedSchedule = makeSchedule();
    const delivery = await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', smsMessageId: 42, reservedAt: NOW });
    await expect(service.fallbackFor(delivery, makeSchedule(), 'provider-refusal', NOW)).resolves.toBe('completed');
    await expect(service.fallbackFor(delivery, makeSchedule(), 'provider-refusal', NOW)).resolves.toBe('already-claimed');
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });

  test('(3) a failed row with a failed linked message claims the fallback', async () => {
    loadedSchedule = makeSchedule();
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', smsMessageId: 42, reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'failed' });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(deliveryTable.rows[0].fallbackChannel).toBe('email');
  });

  test('(6) an unlinked message is found by operationKey before falling back', async () => {
    loadedSchedule = makeSchedule();
    const delivery = await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'failed', operationKey: `reminder:${delivery.id}:text`, channel: 'sms' });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows[0].smsMessageId).toBe(42);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
  });

  test('(6) a failed row with an unlinked accepted message is not retried as a primary', async () => {
    const delivery = await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'failed', reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'accepted', operationKey: `reminder:${delivery.id}:text`, channel: 'sms' });
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
  });

  test('(4) an uncertain email fallback resolves the email, not the refused message', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'uncertain', smsMessageId: 42, fallbackChannel: 'email', reservedAt: NOW });
    smsTable.rows.push({ id: 42, state: 'failed' });
    emailTable.rows.push({ id: 7, operationKey: 'reminder:5:1:2:appointment', state: 'sent' });
    await service.reminderFollowUp(NOW);
    expect(deliveryTable.rows[0].state).toBe('completed');
    expect(sendLabEmail).not.toHaveBeenCalled();
  });

  test('(7) a markReminded failure after an accepted email is only warned about', async () => {
    scheduleUpdate.mockRejectedValueOnce(new Error('db down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
    warn.mockRestore();
    expect(deliveryTable.rows[0].state).toBe('accepted');
  });

  test('(7) a logging failure after an accepted email is only warned about', async () => {
    createLog.mockRejectedValueOnce(new Error('db down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
    warn.mockRestore();
    expect(deliveryTable.rows[0].state).toBe('accepted');
  });

  test('(8) a staff-check database error stops that family instead of answering', async () => {
    smsTable.findAll = async () => { throw new Error('db down'); };
    await expect(service.deliverReminder(makeSchedule(), NOW)).rejects.toThrow('db down');
    expect(sendLabEmail).not.toHaveBeenCalled();
  });

  test('(8) a history database error stops that family instead of choosing wrong', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    let calls = 0;
    smsTable.findAll = async () => { calls += 1; if (calls === 1) return []; throw new Error('db down'); };
    await expect(service.deliverReminder(makeSchedule(), NOW)).rejects.toThrow('db down');
  });

  test('(8) a checkSms database error stops that family instead of answering', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    checkSms.mockRejectedValueOnce(new Error('db down'));
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await expect(service.deliverReminder(schedule, NOW)).rejects.toThrow('db down');
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
  });

  test('(8) a reservation lookup error stops that family and leaves the row retryable', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'reserved', reservedAt: NOW });
    deliveryTable.findOne = async () => { throw new Error('db down'); };
    await expect(service.deliverReminder(makeSchedule(), NOW)).rejects.toThrow('db down');
    expect(deliveryTable.rows[0].state).toBe('reserved');
  });

  test('(8) a reload error after reservation stops that family and leaves the row reserved', async () => {
    scheduleLoader = () => { throw new Error('db down'); };
    await expect(service.deliverReminder(makeSchedule(), NOW)).rejects.toThrow('db down');
    expect(deliveryTable.rows[0].state).toBe('reserved');
    expect(sendLabEmail).not.toHaveBeenCalled();
  });

  test('(9) with the switch off the chosen channel is email whatever the history', async () => {
    smsTable.rows.push(smsHistoryRow({ channel: 'sms' }));
    await expect(service.chooseChannel(makeSchedule())).resolves.toBe('email');
    const schedule = makeSchedule();
    schedule.Appointments[0].Study.ReminderTemplate = null;
    await expect(service.buildCandidates(schedule, 'email', NOW)).resolves.toEqual([]);
  });

  test('(10) a NoMoreContact set during the run stops the email', async () => {
    scheduleLoader = () => { const s = makeSchedule(); s.Family.NoMoreContact = 1; return s; };
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendLabEmail).not.toHaveBeenCalled();
  });

  test('(10) the email body is built from the reloaded record', async () => {
    scheduleLoader = () => { const s = makeSchedule(); s.Family.NamePrimary = 'Fresh Parent'; return s; };
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
    expect(sendLabEmail).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ htmlBody: expect.stringContaining('Fresh Parent') }));
  });

  test('(11) uncertain email with nothing recorded retries after 10 minutes', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'uncertain', reservedAt: new Date(NOW - 11 * 60000) });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(deliveryTable.rows[0].state).toBe('accepted');
  });

  test('(11) uncertain email with nothing recorded waits out the 10 minutes', async () => {
    await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'email', state: 'uncertain', reservedAt: new Date(NOW - 60000) });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(deliveryTable.rows[0].state).toBe('uncertain');
  });

  test('(12) sendMessageReminder links only smsMessageId, never the stale delivery.state', async () => {
    const row = await deliveryTable.create({ labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, channel: 'text', state: 'reserved', reservedAt: NOW });
    const staleInstance = { id: row.id, state: 'failed' };
    await service.sendMessageReminder(makeSchedule(), staleInstance, 'text', NOW);
    expect(row.smsMessageId).toBe(42);
    expect(row.state).toBe('reserved');
  });

  test('(13) a child ownership mismatch warns with the schedule id only', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const schedule = makeSchedule();
    schedule.Appointments[0].Child.FK_Family = 99;
    await service.deliverReminder(schedule, NOW);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('child ownership mismatch'), 5);
    warn.mockRestore();
  });
});

describe('messages refused before the provider was called', () => {
  const refused = { scheduleId: 5, labId: 1, direction: 'out', type: 'Reminder', channel: 'sms', state: 'failed', errorCode: 'NOT_SENT', bookingGeneration: 2 };
  const row = { labId: 1, scheduleId: 5, bookingGeneration: 2, appointmentTime: VISIT, reservedAt: NOW };

  test('an accepted email is not followed by a fallback because of an earlier refused text', async () => {
    const delivery = await deliveryTable.create({ ...row, channel: 'email', state: 'accepted' });
    await smsTable.create({ ...refused, operationKey: `reminder:${delivery.id}:text` });
    await service.reminderFollowUp(NOW);
    expect(sendLabEmail).not.toHaveBeenCalled();
    expect(sendAdminEmail).not.toHaveBeenCalled();
    expect(delivery.state).toBe('accepted');
  });

  test('a failed email after a refused text can be retried', async () => {
    const delivery = await deliveryTable.create({ ...row, channel: 'email', state: 'failed' });
    await smsTable.create({ ...refused, operationKey: `reminder:${delivery.id}:text` });
    await service.deliverReminder(makeSchedule(), NOW);
    expect(sendLabEmail).toHaveBeenCalledTimes(1);
    expect(delivery.state).toBe('accepted');
  });

  test('the booking generation is passed to the message sender', async () => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    const schedule = makeSchedule();
    schedule.Family.PreferredChannel = 'text';
    await service.deliverReminder(schedule, NOW);
    expect(sendAutomatedReminder).toHaveBeenCalledWith(expect.objectContaining({ bookingGeneration: 2 }));
  });
});

describe('a fallback that fails', () => {
  test.each([['email', 'family@example.org'], ['staff-notice', '']])('%s is kept, not repeated at once, and retried after 10 minutes', async (channel, Email) => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    const schedule = makeSchedule();
    Object.assign(schedule.Family, { PreferredChannel: 'text', Email });
    loadedSchedule = schedule;
    sendAutomatedReminder.mockResolvedValue({ state: 'failed', id: 42 });
    const used = channel === 'email' ? sendLabEmail : sendAdminEmail;
    used.mockRejectedValueOnce(new Error('refused'));
    await expect(service.deliverReminder(schedule, NOW)).rejects.toThrow('refused');
    const [delivery] = deliveryTable.rows;
    expect(delivery).toMatchObject({ state: 'failed', fallbackChannel: channel });
    await service.reminderFollowUp(NOW);
    expect(used).toHaveBeenCalledTimes(1);
    await service.reminderFollowUp(new Date(+NOW + 11 * 60000));
    expect(used).toHaveBeenCalledTimes(2);
    expect(delivery.state).toBe('completed');
    expect(sendAutomatedReminder).toHaveBeenCalledTimes(1);
  });
});

describe('contact method and duplicate prevention', () => {
  beforeEach(() => {
    process.env.MESSAGE_REMINDERS_ENABLED = 'true';
    serviceState.settings.LabSettings_1 = { SettingValue: '{"defaultContactMethod":"whatsapp"}' };
  });

  test('booking history outranks explicit email, which outranks the lab default', async () => {
    const s = makeSchedule();
    emailTable.rows.push(historyRow({ emailType: 'ThankYou' }));
    await expect(service.chooseChannel(s)).resolves.toBe('email');
    s.Family.PreferredChannel = 'default';
    await expect(service.chooseChannel(s)).resolves.toBe('whatsapp');
    serviceState.settings.LabSettings_1.SettingValue = '{';
    await expect(service.chooseChannel(s)).resolves.toBe('email');
    s.Family.PreferredChannel = 'email';
    smsTable.rows.push(smsHistoryRow({ type: 'Introduction' }));
    await expect(service.chooseChannel(s)).resolves.toBe('text');
  });

  test.each(['pending', 'sent', 'uncertain'])('a %s staff email blocks an automatic text', async state => {
    smsTable.rows.push(smsHistoryRow());
    emailTable.rows.push(historyRow({ state, emailType: 'Reminder', operationKey: 'manual:1' }));
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ reason: 'staff-reminder' });
    expect(sendAutomatedReminder).not.toHaveBeenCalled();
  });

  test('a previous booking’s manual reminder does not block this booking', async () => {
    emailTable.rows.push(historyRow({ emailType: 'Reminder', Thread: { bookingGeneration: 1 } }));
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'accepted' });
  });

  test('a mixed-lab schedule cannot send a family reminder', async () => {
    const s = makeSchedule();
    const a = s.Appointments[0];
    s.Appointments.push({ ...a, Study: { ...a.Study, FK_Lab: 2 } });
    await expect(service.deliverReminder(s, NOW)).resolves.toMatchObject({ reason: 'shared-check' });
  });

  test('a contact restriction added during a refused text stops email fallback', async () => {
    smsTable.rows.push(smsHistoryRow());
    sendAutomatedReminder.mockImplementationOnce(async () => {
      loadedSchedule = makeSchedule();
      loadedSchedule.Family.NoMoreContact = 1;
      throw Object.assign(new Error('refused'), { preDispatch: true });
    });
    await expect(service.deliverReminder(makeSchedule(), NOW)).resolves.toMatchObject({ status: 'skipped' });
    expect(sendLabEmail).not.toHaveBeenCalled();
  });
});
