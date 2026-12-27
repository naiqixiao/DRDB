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

const WA_KEYS = ['DEMO_WHATSAPP', 'WHATSAPP_ENABLED', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_PUBLIC_URL'];
function withWhatsAppEnv(fn) {
  const saved = Object.fromEntries(WA_KEYS.map((key) => [key, process.env[key]]));
  for (const key of WA_KEYS) delete process.env[key];
  jest.resetModules();
  try { return fn(); } finally {
    for (const key of WA_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('real-Google mode forces WHATSAPP_ENABLED to false and removes Meta credentials', () => {
  withWhatsAppEnv(() => {
    process.env.WHATSAPP_ENABLED = 'true';
    process.env.WHATSAPP_ACCESS_TOKEN = 'token';
    process.env.WHATSAPP_APP_SECRET = 'secret';
    process.env.WHATSAPP_VERIFY_TOKEN = 'verify';
    process.env.WHATSAPP_PUBLIC_URL = 'https://wa.example.org';
    const { applyWhatsAppEnv } = require('../../../demo/install');
    applyWhatsAppEnv(true);
    expect(process.env.WHATSAPP_ENABLED).toBe('false');
    for (const key of ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_PUBLIC_URL']) {
      expect(process.env[key]).toBeUndefined();
    }
  });
});

test('fake mode enables WhatsApp and removes Meta credentials', () => {
  withWhatsAppEnv(() => {
    process.env.WHATSAPP_ENABLED = 'false';
    process.env.WHATSAPP_ACCESS_TOKEN = 'token';
    const { applyWhatsAppEnv } = require('../../../demo/install');
    applyWhatsAppEnv(false);
    expect(process.env.WHATSAPP_ENABLED).toBe('true');
    expect(process.env.WHATSAPP_ACCESS_TOKEN).toBeUndefined();
  });
});

test('fake mode with DEMO_WHATSAPP=off leaves WHATSAPP_ENABLED false', () => {
  withWhatsAppEnv(() => {
    process.env.DEMO_WHATSAPP = 'off';
    process.env.WHATSAPP_ENABLED = 'false';
    const { applyWhatsAppEnv } = require('../../../demo/install');
    applyWhatsAppEnv(false);
    expect(process.env.WHATSAPP_ENABLED).toBe('false');
  });
});

test('the fake WhatsApp catalogue has two usable accounts, one pending and one with buttons', async () => {
  const { BOOKING_TYPES, analyzeTemplate } = require('../../../api/services/whatsapp/templates');
  const fake = require('../../../demo/fakeWhatsApp').createFakeWhatsApp();
  expect(fake.accounts).toHaveLength(2);
  for (const account of fake.accounts) {
    expect(await fake.listPhoneNumbers(account.wabaId)).toEqual([
      { id: account.phoneNumberId, display_phone_number: account.phoneNumber, verified_name: account.verifiedName },
    ]);
    for (const type of BOOKING_TYPES) {
      const template = fake.templateFor(account.wabaId, type);
      expect(template).toBeTruthy();
      expect(analyzeTemplate(template, type)).toEqual({ usable: true, problem: null });
    }
    const all = await fake.listTemplates(account.wabaId);
    expect(analyzeTemplate(all.find((t) => t.status === 'PENDING'), 'Confirmation').usable).toBe(false);
    expect(analyzeTemplate(all.find((t) => t.name === 'demo_with_buttons'), 'Confirmation').usable).toBe(false);
  }
  await expect(fake.getTemplate('999999999999999')).rejects.toMatchObject({ code: 'META_REFUSED', metaCode: 100 });
  const sent = await fake.sendTemplate({ phoneNumberId: fake.accounts[0].phoneNumberId, to: '+14165550123', name: 'demo_confirmation', language: 'en_US', parameters: [] });
  expect(sent.id).toMatch(/^wamid\./);
  fake.failNextSend();
  await expect(fake.sendText({ phoneNumberId: fake.accounts[0].phoneNumberId, to: '+14165550123', body: 'hi' }))
    .rejects.toMatchObject({ code: 'META_REFUSED', metaCode: 132000, definitive: true });
});
