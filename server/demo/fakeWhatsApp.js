'use strict';

// In-memory fake of the Meta WhatsApp Cloud API interface used by
// api/services/whatsapp/whatsappClient for the fake demo and for tests.
// Nothing here makes network calls and no Meta credentials are involved.
// State lives only in this process.
//
// Two business accounts with one number each. Each account has approved,
// named-variable templates for all six booking kinds (the suggested wording
// from api/services/whatsapp/templates), plus one pending template and one
// with buttons to show unusable ones. Sends return { id, status: 'accepted' }
// with wamid. identifiers. failNext() makes the next send fail definitively.

const crypto = require('crypto');
const { BOOKING_TYPES, suggestedBody } = require('../api/services/whatsapp/templates');

function whatsappError(code, message, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

const notFound = () => whatsappError('META_REFUSED', 'Meta did not find that object.', { metaCode: 100, httpStatus: 404, definitive: true });

const ACCOUNTS = [
  { wabaId: '111111111111111', phoneNumberId: '222222222222222', phoneNumber: '+14165550100', verifiedName: 'Baby Lab', labEmail: 'lab-a@example.org' },
  { wabaId: '333333333333333', phoneNumberId: '444444444444444', phoneNumber: '+14165550200', verifiedName: 'Child Lab', labEmail: 'lab-b@example.org' },
];

function buildTemplates(_account, prefix) {
  const templates = BOOKING_TYPES.map((type, i) => ({
    id: `${prefix}${String(i + 1).padStart(3, '0')}`,
    name: `demo_${type.toLowerCase()}`,
    language: 'en_US',
    status: 'APPROVED',
    category: 'UTILITY',
    parameter_format: 'NAMED',
    bookingType: type,
    components: [{ type: 'BODY', text: suggestedBody(type) }],
  }));
  templates.push({
    id: `${prefix}101`, name: 'demo_pending_confirmation', language: 'en_US',
    status: 'PENDING', category: 'UTILITY', parameter_format: 'NAMED', bookingType: null,
    components: [{ type: 'BODY', text: suggestedBody('Confirmation') }],
  });
  templates.push({
    id: `${prefix}102`, name: 'demo_with_buttons', language: 'en_US',
    status: 'APPROVED', category: 'UTILITY', parameter_format: 'NAMED', bookingType: null,
    components: [
      { type: 'BODY', text: suggestedBody('Confirmation') },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Confirm' }] },
    ],
  });
  return templates;
}

function publicTemplate(template) {
  const { bookingType, ...rest } = template;
  return JSON.parse(JSON.stringify(rest));
}

function createFakeWhatsApp() {
  let messages = [];
  let failNext = false;
  const byWaba = new Map(ACCOUNTS.map((account, i) => [account.wabaId, buildTemplates(account, i === 0 ? '90000000000000' : '91000000000000')]));

  const accountFor = (wabaId) => ACCOUNTS.find((account) => account.wabaId === String(wabaId));
  const numberFor = (phoneNumberId) => ACCOUNTS.find((account) => account.phoneNumberId === String(phoneNumberId));
  const allTemplates = () => [...byWaba.values()].flat();

  async function listPhoneNumbers(wabaId) {
    const account = accountFor(wabaId);
    if (!account) throw notFound();
    return [{ id: account.phoneNumberId, display_phone_number: account.phoneNumber, verified_name: account.verifiedName }];
  }

  async function listTemplates(wabaId) {
    const templates = byWaba.get(String(wabaId));
    if (!templates) throw notFound();
    return templates.map(publicTemplate);
  }

  async function getTemplate(templateId) {
    const template = allTemplates().find((entry) => entry.id === String(templateId));
    if (!template) throw notFound();
    return publicTemplate(template);
  }

  function templateFor(wabaId, type) {
    const template = (byWaba.get(String(wabaId)) || []).find((entry) => entry.bookingType === type);
    return template ? publicTemplate(template) : null;
  }

  function changeBody(templateId, body) {
    const template = allTemplates().find((entry) => entry.id === String(templateId));
    if (!template) throw notFound();
    const bodyPart = template.components.find((component) => component.type === 'BODY');
    if (bodyPart) bodyPart.text = String(body);
    return publicTemplate(template);
  }

  function nextId() {
    return `wamid.${crypto.randomBytes(12).toString('hex')}`;
  }

  function refuseNext() {
    if (!failNext) return false;
    failNext = false;
    throw whatsappError('META_REFUSED', 'Meta refused the request (132000).', { metaCode: 132000, httpStatus: 400, definitive: true });
  }

  async function sendTemplate({ phoneNumberId, to, name, language, parameters, reference } = {}) {
    if (!numberFor(phoneNumberId)) throw notFound();
    refuseNext();
    const message = { id: nextId(), phoneNumberId: String(phoneNumberId), to, kind: 'template', name, language, parameters: parameters || [], reference: reference ?? null, status: 'accepted', at: new Date().toISOString() };
    messages.push(message);
    return { id: message.id, status: 'accepted' };
  }

  async function sendText({ phoneNumberId, to, body, reference } = {}) {
    if (!numberFor(phoneNumberId)) throw notFound();
    refuseNext();
    const message = { id: nextId(), phoneNumberId: String(phoneNumberId), to, kind: 'text', body, reference: reference ?? null, status: 'accepted', at: new Date().toISOString() };
    messages.push(message);
    return { id: message.id, status: 'accepted' };
  }

  function failNextSend() {
    failNext = true;
    return { failed: 'next' };
  }

  function reset() {
    messages = [];
    failNext = false;
    for (const wabaId of byWaba.keys()) {
      byWaba.set(wabaId, buildTemplates(null, wabaId === ACCOUNTS[0].wabaId ? '90000000000000' : '91000000000000'));
    }
    provider.messages = messages;
  }

  const provider = {
    accounts: ACCOUNTS,
    listPhoneNumbers,
    listTemplates,
    getTemplate,
    templateFor,
    changeBody,
    sendTemplate,
    sendText,
    failNextSend,
    reset,
    messages,
  };

  return provider;
}

// The singleton used by the demo installer. Tests that need isolation use
// createFakeWhatsApp() instead.
const fakeWhatsApp = createFakeWhatsApp();
fakeWhatsApp.createFakeWhatsApp = createFakeWhatsApp;

module.exports = fakeWhatsApp;
