'use strict';

const KEYS = ['DEMO_GOOGLE', 'DEMO_SMS', 'SMS_ENABLED', 'TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY', 'TWILIO_API_SECRET', 'TWILIO_AUTH_TOKEN'];
let saved;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  jest.resetModules();
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

test('real-Google mode forces SMS_ENABLED to false', () => {
  process.env.SMS_ENABLED = 'true';
  const { applySmsEnv } = require('../../../demo/install');
  applySmsEnv(true);
  expect(process.env.SMS_ENABLED).toBe('false');
});

test('fake mode enables texting and removes TWILIO_* variables', () => {
  process.env.SMS_ENABLED = 'false';
  process.env.TWILIO_ACCOUNT_SID = 'AC123';
  process.env.TWILIO_API_KEY = 'key';
  process.env.TWILIO_API_SECRET = 'secret';
  process.env.TWILIO_AUTH_TOKEN = 'token';
  const { applySmsEnv } = require('../../../demo/install');
  applySmsEnv(false);
  expect(process.env.SMS_ENABLED).toBe('true');
  for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY', 'TWILIO_API_SECRET', 'TWILIO_AUTH_TOKEN']) {
    expect(process.env[key]).toBeUndefined();
  }
});

test('fake mode with DEMO_SMS=off leaves SMS_ENABLED alone but still removes TWILIO_* variables', () => {
  process.env.DEMO_SMS = 'off';
  process.env.SMS_ENABLED = 'false';
  process.env.TWILIO_ACCOUNT_SID = 'AC123';
  const { applySmsEnv } = require('../../../demo/install');
  applySmsEnv(false);
  expect(process.env.SMS_ENABLED).toBe('false');
  expect(process.env.TWILIO_ACCOUNT_SID).toBeUndefined();
});
