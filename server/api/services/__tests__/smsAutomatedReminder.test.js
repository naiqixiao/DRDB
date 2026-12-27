'use strict';

// Automated reminders reuse the manual reservation/dispatch machinery, but
// with actorId null, purpose 'reminders' and a delivery-derived key.
// These tests use real Model.build instances for SmsMessage rows.

const { Op } = require('sequelize');
const Sequelize = require('sequelize');
const mockDb = new Sequelize('test', 'test', 'test', { dialect: 'mariadb', logging: false });
const smsModels = require('../../models/sms')(mockDb);

function matches(row, where = {}) {
  return Object.entries(where).every(([key, expected]) => {
    const value = row[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      return Object.entries(expected).every(([op, operand]) => {
        if (op === Op.gt) return value > operand;
        if (op === Op.lt) return value < operand;
        if (op === Op.ne) return value !== operand;
        if (op === Op.in) return operand.includes(value);
        if (op === Op.notIn) return !operand.includes(value);
        return false;
      });
    }
    return value === expected;
  });
}

function makeTable(Model) {
  const rows = [];
  let nextId = 1;
  return {
    rows,
    async findOne({ where } = {}) { return rows.find(row => matches(row, where)) ?? null; },
    async findAll({ where } = {}) { return rows.filter(row => matches(row, where)); },
    async findByPk(id) { return rows.find(row => row.id === Number(id)) ?? null; },
    async count({ where } = {}) { return rows.filter(row => matches(row, where)).length; },
    async sum() { return 0; },
    async create(values) {
      if (Model) {
        const instance = Model.build({ ...values, id: nextId++ });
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
      for (const row of rows) if (matches(row, where)) {
        if (typeof row.set === 'function') row.set(values); else Object.assign(row, values);
        changed += 1;
      }
      return [changed];
    },
  };
}

const tables = {};
function resetTables() {
  tables.smsMessage = makeTable(smsModels.smsMessage);
  tables.smsSender = makeTable(null);
  tables.whatsappSender = makeTable(null);
  tables.smsConversation = makeTable(null);
  tables.smsDeliveryEvent = makeTable(null);
  tables.smsTemplate = makeTable(null);
  tables.whatsappTemplate = makeTable(null);
}

const mockCheckSms = jest.fn();
const mockSmsPurpose = jest.fn((type, schedule, opts = {}) => opts.automated ? 'reminders' : 'scheduling');
jest.mock('../../models/DRDB', () => ({
  get smsMessage() { return tables.smsMessage; },
  get smsSender() { return tables.smsSender; },
  get whatsappSender() { return tables.whatsappSender; },
  get smsConversation() { return tables.smsConversation; },
  get smsDeliveryEvent() { return tables.smsDeliveryEvent; },
  get smsTemplate() { return tables.smsTemplate; },
  get whatsappTemplate() { return tables.whatsappTemplate; },
  sequelize: { transaction: async cb => cb({ LOCK: { UPDATE: 'UPDATE' } }) },
}));
jest.mock('../communication/contactPolicy', () => ({
  REASONS: { SMS_NOT_ALLOWED: 'not allowed' },
  smsPurpose: (...args) => mockSmsPurpose(...args),
  checkSms: mockCheckSms,
}));
jest.mock('../communication/bookingContext', () => {
  const actual = jest.requireActual('../communication/bookingContext');
  return { ...actual, loadContext: jest.fn(async () => context) };
});
const mockTwilioSend = jest.fn();
jest.mock('../sms/twilioClient', () => ({ sendMessage: mockTwilioSend, usingFake: () => false }));
const mockGetTemplate = jest.fn();
const mockSendTemplate = jest.fn();
jest.mock('../whatsapp/whatsappClient', () => ({ getTemplate: mockGetTemplate, sendTemplate: mockSendTemplate, sendText: jest.fn() }));

const context = {
  labId: 1, selection: [{ id: 3 }],
  schedule: { id: 5, FK_Family: 11, AppointmentTime: '2027-01-14T15:00:00.000Z', BookingGeneration: 2, Status: 'Confirmed', Completed: 0 },
  appointmentIds: [3],
  presentation: { appointments: [{ studyType: 'In-Person', childName: 'Mia', studyName: 'Language' }] },
};
const smsSender = { id: 1, labId: 1, phoneNumber: '+14165550100', messagingServiceSid: 'MG1', displayName: 'Maple Lab', visitLocation: 'Room 204', enabled: true };
const whatsappSender = { id: 2, labId: 1, phoneNumberId: '101', wabaId: '555', phoneNumber: '+14165550100', displayName: 'Maple Lab', visitLocation: 'Room 204', enabled: true };

const send = require('../sms/send');
const NOW = new Date('2027-01-13T17:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  process.env.MESSAGE_REMINDERS_ENABLED = 'true';
  resetTables();
  tables.smsSender.rows.push({ ...smsSender });
  tables.whatsappSender.rows.push({ ...whatsappSender });
  mockCheckSms.mockImplementation(async ({ channel }) => ({
    eligible: true, reasons: [], phone: '+14165550123',
    facts: { sender: channel === 'whatsapp' ? whatsappSender : smsSender, timeZone: 'America/Toronto' },
  }));
  mockTwilioSend.mockResolvedValue({ sid: 'SM1', status: 'queued' });
  mockGetTemplate.mockResolvedValue({
    id: '77', name: 'visit_reminder', language: 'en_US', status: 'APPROVED', category: 'UTILITY', parameter_format: 'NAMED',
    components: [{ type: 'BODY', text: 'Hello from {{lab}}: A reminder of your visit tomorrow, {{when}}. Where: {{where}}. Reply STOP to opt out.' }],
  });
  tables.whatsappTemplate.rows.push({
    id: 9, labId: 1, type: 'Reminder', templateId: '77', name: 'visit_reminder', language: 'en_US',
    body: 'Hello from {{lab}}: A reminder of your visit tomorrow, {{when}}. Where: {{where}}. Reply STOP to opt out.', footer: null,
    status: 'APPROVED', category: 'UTILITY', checkedAt: new Date('2027-01-01T00:00:00Z'),
  });
});

test('an automated text is actorless, uses the reminders purpose and a delivery key', async () => {
  const result = await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW });
  expect(result.state).toBe('accepted');
  expect(mockSmsPurpose).toHaveBeenCalledWith('Reminder', context.schedule, { automated: true });
  const row = tables.smsMessage.rows[0];
  expect(row).toBeInstanceOf(smsModels.smsMessage);
  expect(row.actorId).toBeNull();
  expect(row.operationKey).toBe('reminder:7:text');
  expect(row.type).toBe('Reminder');
  expect(mockTwilioSend).toHaveBeenCalledTimes(1);
});

test('an automated text always names the lab and carries Reply STOP, even when not first', async () => {
  // A prior accepted message makes isFirstMessage false; the lab name and
  // opt-out must still be added.
  tables.smsMessage.rows.push({ id: 99, senderId: 1, channel: 'sms', toNumber: '+14165550123', direction: 'out', type: 'Confirmation', state: 'accepted' });
  await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW });
  const row = tables.smsMessage.rows.find(r => r.operationKey === 'reminder:7:text');
  expect(row.body).toContain('Maple Lab');
  expect(row.body).toMatch(/Reply STOP to opt out\./);
});

test('an existing operation key returns the prior message and never sends again', async () => {
  await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW });
  const again = await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW });
  expect(again.prior).toBe(true);
  expect(again.state).toBe('accepted');
  expect(mockTwilioSend).toHaveBeenCalledTimes(1);
});

test('a policy refusal before dispatch is flagged preDispatch and creates no message', async () => {
  mockCheckSms.mockResolvedValue({ eligible: false, reasons: ['QUIET_HOURS'], phone: '+14165550123', facts: { sender: smsSender, timeZone: 'America/Toronto' } });
  await expect(send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW }))
    .rejects.toMatchObject({ code: 'SMS_NOT_ALLOWED', preDispatch: true });
  expect(tables.smsMessage.rows).toHaveLength(0);
  expect(mockTwilioSend).not.toHaveBeenCalled();
});

test('an automated WhatsApp reminder refreshes the template outside the transaction and uses reminders purpose', async () => {
  mockSendTemplate.mockResolvedValue({ id: 'wamid.1', status: 'accepted' });
  const result = await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'whatsapp', deliveryId: 7, now: NOW });
  expect(result.state).toBe('accepted');
  expect(mockGetTemplate).toHaveBeenCalledWith('77');
  expect(mockSmsPurpose).toHaveBeenCalledWith('Reminder', context.schedule, { automated: true });
  expect(mockSendTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'visit_reminder', language: 'en_US', reference: expect.any(String) }));
  const row = tables.smsMessage.rows[0];
  expect(row.operationKey).toBe('reminder:7:whatsapp');
  expect(row.actorId).toBeNull();
});

test('manual purpose is unchanged by the automated flag', async () => {
  expect(mockSmsPurpose('Reminder', context.schedule)).toBe('scheduling');
  expect(mockSmsPurpose('Reminder', context.schedule, { automated: true })).toBe('reminders');
});

afterEach(() => { delete process.env.MESSAGE_REMINDERS_ENABLED; });

test('(9) with the switch off an automated reminder refuses before dispatch', async () => {
  delete process.env.MESSAGE_REMINDERS_ENABLED;
  await expect(send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW }))
    .rejects.toMatchObject({ preDispatch: true });
  expect(mockTwilioSend).not.toHaveBeenCalled();
  expect(tables.smsMessage.rows).toHaveLength(0);
});

test('(9) with the switch off a prior message is still returned, never resent', async () => {
  tables.smsMessage.rows.push({ id: 5, senderId: 1, channel: 'sms', direction: 'out', type: 'Reminder', state: 'accepted', operationKey: 'reminder:7:text' });
  delete process.env.MESSAGE_REMINDERS_ENABLED;
  const result = await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW });
  expect(result.prior).toBe(true);
  expect(result.state).toBe('accepted');
  expect(mockTwilioSend).not.toHaveBeenCalled();
});

test('(5) a dispatch error after the provider call is uncertain, not preDispatch', async () => {
  const original = tables.smsMessage.findByPk;
  tables.smsMessage.findByPk = async () => { throw new Error('db down'); };
  try {
    const error = await send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW }).catch(e => e);
    expect(error).toMatchObject({ uncertain: true, smsMessageId: expect.any(Number) });
    expect(error.preDispatch).toBeFalsy();
  } finally { tables.smsMessage.findByPk = original; }
  expect(mockTwilioSend).toHaveBeenCalledTimes(1);
});

test('(5) a recheck refusal inside dispatch is preDispatch (failed/NOT_SENT)', async () => {
  let calls = 0;
  mockCheckSms.mockImplementation(async ({ channel }) => {
    calls += 1;
    if (calls === 1) return { eligible: true, reasons: [], phone: '+14165550123', facts: { sender: channel === 'whatsapp' ? whatsappSender : smsSender, timeZone: 'America/Toronto' } };
    return { eligible: false, reasons: ['QUIET_HOURS'], phone: '+14165550123', facts: { sender: smsSender, timeZone: 'America/Toronto' } };
  });
  await expect(send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW }))
    .rejects.toMatchObject({ preDispatch: true });
  expect(mockTwilioSend).not.toHaveBeenCalled();
  expect(tables.smsMessage.rows[0].state).toBe('failed');
  expect(tables.smsMessage.rows[0].errorCode).toBe('NOT_SENT');
});

test('a booking that changed since the reservation is refused before dispatch', async () => {
  process.env.MESSAGE_REMINDERS_ENABLED = 'true';
  await expect(send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7,
    bookingGeneration: Number(context.schedule.BookingGeneration) + 1, now: NOW }))
    .rejects.toMatchObject({ code: 'BOOKING_CHANGED', preDispatch: true });
  expect(tables.smsMessage.rows).toHaveLength(0);
  expect(mockTwilioSend).not.toHaveBeenCalled();
});

test('an earlier attempt that never reached the provider is a refusal before dispatch, a provider refusal is not', async () => {
  process.env.MESSAGE_REMINDERS_ENABLED = 'true';
  const args = { labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text', deliveryId: 7, now: NOW };
  const row = { id: 50, channel: 'sms', operationKey: 'reminder:7:text', state: 'failed', errorCode: 'NOT_SENT' };
  tables.smsMessage.rows.push(row);
  await expect(send.sendAutomatedReminder(args)).rejects.toMatchObject({ code: 'NOT_SENT', preDispatch: true });
  row.errorCode = '30006';
  await expect(send.sendAutomatedReminder(args)).resolves.toMatchObject({ state: 'failed', prior: true });
  expect(mockTwilioSend).not.toHaveBeenCalled();
});

test.each([{ expectedFamilyId: -1 }, { expectedTime: new Date(0) }])('a stale booking snapshot %j stops automated dispatch', async snapshot => {
  process.env.MESSAGE_REMINDERS_ENABLED = 'true';
  await expect(send.sendAutomatedReminder({ labId: 1, scheduleId: 5, appointmentIds: [3], channel: 'text',
    deliveryId: 7, now: NOW, ...snapshot })).rejects.toMatchObject({ code: 'BOOKING_CHANGED', preDispatch: true });
  expect(tables.smsMessage.rows).toHaveLength(0);
  expect(mockTwilioSend).not.toHaveBeenCalled();
});
