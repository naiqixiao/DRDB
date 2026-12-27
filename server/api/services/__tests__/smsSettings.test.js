'use strict';

const { Op } = require('sequelize');

function hit(row, where) {
  return Object.entries(where).every(([field, expected]) => {
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if (Op.in in expected) return expected[Op.in].includes(row[field]);
      if (Op.ne in expected) return row[field] !== expected[Op.ne];
      return false;
    }
    return row[field] === expected;
  });
}

function makeTable() {
  let rows = [];
  let nextId = 0;
  const wrap = (data) => Object.assign(data, {
    update: async (changes) => { Object.assign(data, changes); return data; },
    destroy: async () => { rows = rows.filter((row) => row !== data); },
  });
  return {
    get rows() { return rows; },
    reset() { rows = []; nextId = 0; },
    findOne: async ({ where }) => rows.find((row) => hit(row, where)) || null,
    findAll: async ({ where, order, limit } = {}) => {
      let found = where ? rows.filter((row) => hit(row, where)) : [...rows];
      if (order && order[0]) {
        const [field, direction] = order[0];
        found = [...found].sort((a, b) => (direction === 'DESC' ? b[field] - a[field] : a[field] - b[field]));
      }
      return limit ? found.slice(0, limit) : found;
    },
    create: async (data) => { const row = wrap({ id: ++nextId, ...data }); rows.push(row); return row; },
  };
}

const mockSmsSender = makeTable();
const mockSmsTemplate = makeTable();
const mockSmsMessage = makeTable();

jest.mock('../../models/DRDB', () => ({ smsSender: mockSmsSender, smsTemplate: mockSmsTemplate, smsMessage: mockSmsMessage }));
jest.mock('../settingsAudit', () => jest.fn(async () => {}));
jest.mock('../sms/send', () => ({
  BOOKING_TYPES: ['Confirmation', 'ScheduleUpdate', 'Reminder', 'Reschedule', 'cancelledReminder', 'noShowReminder'],
  sendTest: jest.fn(async () => ({ id: 99, state: 'accepted', errorCode: null, segments: 1, conversationId: null })),
}));
jest.mock('../sms/config', () => ({
  testNumbers: () => ['+14165550101', '+19055550102'],
  webhookReady: () => true,
}));
jest.mock('../sms/twilioClient', () => ({ configured: () => true }));
jest.mock('../communication/contactPolicy', () => ({ smsEnabled: () => true }));

const settings = require('../sms/settings');
const audit = require('../settingsAudit');
const send = require('../sms/send');

const validSender = {
  labId: 1, actorId: 7, phoneNumber: '(416) 555-0101', messagingServiceSid: '',
  displayName: 'Example Lab, University', visitLocation: 'Room 1', enabled: false,
};

beforeEach(() => {
  mockSmsSender.reset();
  mockSmsTemplate.reset();
  mockSmsMessage.reset();
  jest.clearAllMocks();
  send.sendTest.mockResolvedValue({ id: 99, state: 'accepted', errorCode: null, segments: 1, conversationId: null });
});

describe('getSettings', () => {
  test('returns defaults, masked test numbers and only failed outgoing texts, with no body or full number', async () => {
    await mockSmsMessage.create({ labId: 1, channel: 'sms', direction: 'out', type: 'Confirmation', state: 'failed', errorCode: '30001', body: 'secret body', toNumber: '+14165550123', createdAt: new Date('2027-01-05T12:00:00Z') });
    await mockSmsMessage.create({ labId: 1, channel: 'sms', direction: 'out', type: 'Reminder', state: 'delivered', errorCode: null, body: 'secret body', toNumber: '+14165550123', createdAt: new Date('2027-01-05T12:01:00Z') });
    await mockSmsMessage.create({ labId: 1, channel: 'sms', direction: 'out', type: 'Reminder', state: 'uncertain', errorCode: null, body: 'secret body', toNumber: '+19055550123', createdAt: new Date('2027-01-05T12:02:00Z') });
    await mockSmsMessage.create({ labId: 2, channel: 'sms', direction: 'out', type: 'Reminder', state: 'failed', errorCode: '30001', body: 'secret body', toNumber: '+14165550123', createdAt: new Date('2027-01-05T12:03:00Z') });

    const result = await settings.getSettings(1);
    expect(result.sender).toBeNull();
    expect(result).toMatchObject({ systemEnabled: true, providerReady: true, webhookReady: true });
    expect(result.testNumbers).toEqual(['***-***-0101', '***-***-0102']);
    expect(result.templates.map((t) => t.type)).toEqual(['Confirmation', 'ScheduleUpdate', 'Reminder', 'Reschedule', 'cancelledReminder', 'noShowReminder']);
    expect(result.templates[0]).toMatchObject({ version: 0, isDefault: true });
    expect(result.templates[0].segments).toBeGreaterThan(0);
    expect(['ok', 'warn']).toContain(result.templates[0].level);
    expect(result.failures).toHaveLength(2);
    expect(result.failures[0]).toMatchObject({ type: 'Reminder', state: 'uncertain', to: '***-***-0123' });
    expect(result.failures[1]).toMatchObject({ type: 'Confirmation', state: 'failed', errorCode: '30001', to: '***-***-0123' });
    const json = JSON.stringify(result);
    expect(json).not.toContain('secret body');
    expect(json).not.toContain('+14165550123');
    expect(json).not.toContain('4165550123');
    expect(json).not.toContain('+19055550123');
  });

  test('returns the saved sender and saved template wording', async () => {
    await mockSmsSender.create({ labId: 1, phoneNumber: '+14165550101', messagingServiceSid: null, displayName: 'Example Lab', visitLocation: 'Room 1', enabled: true, lastSyncAt: new Date('2027-01-05T12:00:00Z'), syncError: null });
    await mockSmsTemplate.create({ labId: 1, type: 'Confirmation', body: '{lab}: See you {when}.', version: 3, editedBy: 7, approvedAt: new Date() });
    const result = await settings.getSettings(1);
    expect(result.sender).toMatchObject({ phoneNumber: '+14165550101', displayName: 'Example Lab', enabled: true });
    expect(result.templates.find((t) => t.type === 'Confirmation')).toMatchObject({ body: '{lab}: See you {when}.', version: 3, isDefault: false });
  });
});

describe('saveSender', () => {
  test.each([
    ['US number', { phoneNumber: '212-555-0101' }],
    ['short number', { phoneNumber: '555-0101' }],
    ['bad Messaging Service ID', { messagingServiceSid: 'MG123' }],
    ['one-character name', { displayName: 'A' }],
    ['name over 80 characters', { displayName: 'x'.repeat(81) }],
    ['visit location over 160 characters', { visitLocation: 'x'.repeat(161) }],
    ['enabled not boolean', { enabled: 'yes' }],
  ])('refuses %s', async (_, changes) => {
    await expect(settings.saveSender({ ...validSender, ...changes })).rejects.toMatchObject({ status: 400 });
    expect(mockSmsSender.rows).toHaveLength(0);
  });

  test('refuses enabling without a name or without a number', async () => {
    await expect(settings.saveSender({ ...validSender, enabled: true, displayName: '' })).rejects.toMatchObject({ status: 400 });
    await expect(settings.saveSender({ ...validSender, enabled: true, phoneNumber: '' })).rejects.toMatchObject({ status: 400 });
    expect(mockSmsSender.rows).toHaveLength(0);
  });

  test('saves a disabled sender without a name and audits setting names only', async () => {
    const result = await settings.saveSender(validSender);
    expect(result).toMatchObject({ phoneNumber: '+14165550101', displayName: 'Example Lab, University', enabled: false });
    expect(mockSmsSender.rows).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][2]).toEqual(['sender']);
    expect(JSON.stringify(audit.mock.calls[0])).not.toContain('+14165550101');
    expect(JSON.stringify(audit.mock.calls[0])).not.toContain('Example Lab');
  });

  test('accepts a valid Messaging Service ID', async () => {
    const result = await settings.saveSender({ ...validSender, messagingServiceSid: `MG${'a'.repeat(32)}` });
    expect(result.messagingServiceSid).toBe(`MG${'a'.repeat(32)}`);
  });

  test('refuses a number already used by another lab', async () => {
    await mockSmsSender.create({ labId: 2, phoneNumber: '+14165550101', enabled: false });
    await expect(settings.saveSender(validSender)).rejects.toMatchObject({ status: 409 });
    expect(mockSmsSender.rows).toHaveLength(1);
  });

  test('changing the number clears sync fields, keeping the same number does not', async () => {
    const row = await mockSmsSender.create({ labId: 1, phoneNumber: '+14165550101', displayName: 'Example Lab', enabled: true, lastSyncAt: new Date('2027-01-05T12:00:00Z'), syncCursor: new Date('2027-01-05T11:00:00Z'), syncError: 'stale' });
    await settings.saveSender({ ...validSender, phoneNumber: '905-555-0101', enabled: true });
    expect(row.lastSyncAt).toBeNull();
    expect(row.syncCursor).toBeNull();
    expect(row.syncError).toBeNull();
    expect(row.phoneNumber).toBe('+19055550101');

    row.lastSyncAt = new Date('2027-01-06T12:00:00Z');
    await settings.saveSender({ ...validSender, phoneNumber: '905-555-0101', enabled: true });
    expect(row.lastSyncAt).toEqual(new Date('2027-01-06T12:00:00Z'));
  });
});

describe('saveTemplate and deleteTemplate', () => {
  const validBody = '{lab}: Your visit is booked for {when}. {where}';

  test.each([
    ['a non-booking type', { type: 'Introduction', body: validBody, version: 0 }],
    ['an offer-only placeholder', { type: 'Confirmation', body: '{lab} {formLink}', version: 0 }],
    ['a missing visit time', { type: 'Reschedule', body: '{lab} {when}', version: 0 }],
    ['an unknown placeholder', { type: 'Confirmation', body: '{lab} {bogus}', version: 0 }],
    ['wording without {lab}', { type: 'Confirmation', body: 'Your visit is booked for {when}.', version: 0 }],
    ['empty wording', { type: 'Confirmation', body: '   ', version: 0 }],
    ['wording over four segments', { type: 'Confirmation', body: `{lab} ${'x'.repeat(1000)}`, version: 0 }],
  ])('refuses %s', async (_, changes) => {
    await expect(settings.saveTemplate({ labId: 1, actorId: 7, ...changes })).rejects.toMatchObject({ status: 400 });
    expect(mockSmsTemplate.rows).toHaveLength(0);
  });

  test('refuses a stale version and raises the version on save', async () => {
    await expect(settings.saveTemplate({ labId: 1, actorId: 7, type: 'Confirmation', body: validBody, version: 1 })).rejects.toMatchObject({ status: 409 });
    const saved = await settings.saveTemplate({ labId: 1, actorId: 7, type: 'Confirmation', body: validBody, version: 0 });
    expect(saved).toMatchObject({ version: 1, isDefault: false });
    expect(saved.segments).toBeGreaterThan(0);
    expect(mockSmsTemplate.rows[0].editedBy).toBe(7);
    expect(mockSmsTemplate.rows[0].approvedAt).toBeTruthy();
    await expect(settings.saveTemplate({ labId: 1, actorId: 7, type: 'Confirmation', body: validBody, version: 0 })).rejects.toMatchObject({ status: 409 });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(audit.mock.calls[0])).not.toContain(validBody);
  });

  test('delete returns to the default wording', async () => {
    await settings.saveTemplate({ labId: 1, actorId: 7, type: 'Confirmation', body: validBody, version: 0 });
    const reset = await settings.deleteTemplate({ labId: 1, actorId: 7, type: 'Confirmation' });
    expect(reset).toMatchObject({ version: 0, isDefault: true });
    expect(reset.body).toContain('Your visit is booked for {when}.');
    expect(mockSmsTemplate.rows).toHaveLength(0);
    await expect(settings.deleteTemplate({ labId: 1, actorId: 7, type: 'Introduction' })).rejects.toMatchObject({ status: 400 });
  });
});

test('sendTestText delegates to sendTest', async () => {
  const result = await settings.sendTestText({ labId: 1, actorId: 7, to: '416-555-0101', type: 'Confirmation' });
  expect(send.sendTest).toHaveBeenCalledWith({ labId: 1, actorId: 7, to: '416-555-0101', type: 'Confirmation' });
  expect(result.state).toBe('accepted');
});

describe('settings routes', () => {
  const express = require('express');
  const request = require('supertest');
  const router = require('../../routes/smsSettings');

  const appFor = (role) => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.smsUser = { id: 7, Role: role }; req.smsLab = 1; next(); });
    app.use('/api/sms/settings', router);
    app.use((error, req, res, next) => res.status(error.status || 500).json({ message: error.message }));
    return app;
  };

  test.each(['RA', 'GradStudent', 'PostDoc'])('refuses %s on reads and writes', async (role) => {
    const app = appFor(role);
    expect((await request(app).get('/api/sms/settings')).status).toBe(403);
    expect((await request(app).put('/api/sms/settings/sender').send(validSender)).status).toBe(403);
    expect((await request(app).post('/api/sms/settings/test').send({ to: '416-555-0101', type: 'Confirmation' })).status).toBe(403);
    expect(mockSmsSender.rows).toHaveLength(0);
    expect(send.sendTest).not.toHaveBeenCalled();
  });

  test.each(['Admin', 'PI', 'Lab manager'])('allows %s to read settings', async (role) => {
    const response = await request(appFor(role)).get('/api/sms/settings');
    expect(response.status).toBe(200);
    expect(response.body.templates).toHaveLength(6);
  });

  test.each(['PI', 'Lab manager'])('refuses a test send by %s', async role => {
    await request(appFor(role)).post('/api/sms/settings/test').send({}).expect(403);
    expect(send.sendTest).not.toHaveBeenCalled();
  });

  test('saves a sender and sends a test through HTTP', async () => {
    const app = appFor('Admin');
    const saved = await request(app).put('/api/sms/settings/sender').send(validSender);
    expect(saved.status).toBe(200);
    expect(saved.body.phoneNumber).toBe('+14165550101');
    const test = await request(app).post('/api/sms/settings/test').send({ to: '416-555-0101', type: 'Confirmation' });
    expect(test.status).toBe(200);
    expect(test.body.state).toBe('accepted');
  });

  test('reports a template version conflict through HTTP', async () => {
    const app = appFor('Admin');
    const first = await request(app).put('/api/sms/settings/templates/Confirmation').send({ body: '{lab}: Your visit is booked for {when}.', version: 0 });
    expect(first.status).toBe(200);
    const stale = await request(app).put('/api/sms/settings/templates/Confirmation').send({ body: '{lab}: Your visit is booked for {when}.', version: 0 });
    expect(stale.status).toBe(409);
  });
});
