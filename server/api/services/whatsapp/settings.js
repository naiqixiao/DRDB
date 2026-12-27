'use strict';

const { Op } = require('sequelize');
const model = require('../../models/DRDB');
const audit = require('../settingsAudit');

// Meta calls run outside the transaction. Verify the sender again under the
// same lock used by dispatch before committing anything fetched for it.
function withSender(labId, expected, work) {
  const phoneId = expected?.phoneNumberId;
  const account = expected?.wabaId;
  return model.sequelize.transaction(async transaction => {
    const current = await model.whatsappSender.findOne({ where: { labId }, transaction, lock: transaction.LOCK.UPDATE });
    if (current?.id !== expected?.id || current?.phoneNumberId !== phoneId || current?.wabaId !== account) {
      fail(409, 'SENDER_CHANGED', 'The WhatsApp account changed. Reload the settings and try again.');
    }
    return work(current, transaction);
  });
}
const { maskPhone } = require('../sms/phone');
const config = require('./config');
const client = require('./whatsappClient');
const { BOOKING_TYPES, SUGGESTED_TEMPLATES, analyzeTemplate, extractParts } = require('./templates');
const { whatsappEnabled } = require('../communication/contactPolicy');

const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };

/** Meta failures keep their code, with the HTTP status the API reports. */
function metaFail(error) {
  if (error && error.status) throw error;
  if (error?.code === 'WHATSAPP_DISABLED') fail(503, 'WHATSAPP_DISABLED', 'WhatsApp is not configured on the server.');
  if (error?.code === 'META_UNREACHABLE') fail(502, 'META_UNREACHABLE', 'Meta did not answer.');
  if (error?.code === 'META_REFUSED') fail(502, 'META_REFUSED', 'Meta refused the request.');
  throw error;
}

function senderShape(row) {
  return {
    phoneNumberId: row.phoneNumberId,
    wabaId: row.wabaId,
    phoneNumber: row.phoneNumber ?? null,
    verifiedName: row.verifiedName ?? null,
    displayName: row.displayName ?? null,
    visitLocation: row.visitLocation ?? null,
    enabled: Boolean(row.enabled),
    lastWebhookAt: row.lastWebhookAt ?? null,
  };
}

function mappingFor(type, row) {
  return {
    type,
    suggestedBody: SUGGESTED_TEMPLATES[type],
    mapped: row ? {
      name: row.name, language: row.language, header: row.header ?? null, body: row.body ?? null, footer: row.footer ?? null,
      status: row.status, category: row.category, checkedAt: row.checkedAt ?? null,
    } : null,
  };
}

async function getSettings(labId) {
  const [senderRow, savedTemplates, failureRows] = await Promise.all([
    model.whatsappSender.findOne({ where: { labId } }),
    model.whatsappTemplate.findAll({ where: { labId } }),
    model.smsMessage.findAll({
      where: { labId, direction: 'out', channel: 'whatsapp', state: { [Op.in]: ['failed', 'undelivered', 'uncertain'] } },
      order: [['id', 'DESC']],
      limit: 20,
    }),
  ]);
  const byType = new Map(savedTemplates.map((row) => [row.type, row]));
  return {
    sender: senderRow ? senderShape(senderRow) : null,
    systemEnabled: whatsappEnabled(),
    providerReady: client.configured(),
    webhookReady: config.webhookReady(),
    webhookUrl: config.webhookUrl(),
    testNumbers: config.testNumbers().map(maskPhone),
    templates: BOOKING_TYPES.map((type) => mappingFor(type, byType.get(type) || null)),
    failures: failureRows.map((row) => ({
      id: row.id,
      type: row.type,
      state: row.state,
      errorCode: row.errorCode ?? null,
      at: row.createdAt,
      to: maskPhone(row.toNumber),
    })),
  };
}

const parsePrevious = text => [...new Set(String(text || '').split(',').map(value => value.trim()).filter(Boolean))];
const normalizeMetaNumber = value => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `+${digits}` : null;
};

async function saveSender({ labId, actorId, phoneNumberId, wabaId, displayName, visitLocation, enabled }) {
  if (typeof enabled !== 'boolean') fail(400, 'INVALID_ENABLED', 'Enabled must be true or false.');
  const phoneId = typeof phoneNumberId === 'string' ? phoneNumberId.trim() : '';
  if (!/^\d{1,32}$/.test(phoneId)) fail(400, 'INVALID_PHONE_NUMBER_ID', 'Enter the phone number ID Meta assigned.');
  const waba = typeof wabaId === 'string' ? wabaId.trim() : '';
  if (!/^\d{1,32}$/.test(waba)) fail(400, 'INVALID_WABA_ID', 'Enter the WhatsApp Business Account ID Meta assigned.');

  let name = null;
  if (displayName !== null && displayName !== undefined && String(displayName).trim() !== '') {
    if (typeof displayName !== 'string') fail(400, 'INVALID_DISPLAY_NAME', 'How messages name the lab must be 2 to 80 characters.');
    name = displayName.trim();
    if (name.length < 2 || name.length > 80) fail(400, 'INVALID_DISPLAY_NAME', 'How messages name the lab must be 2 to 80 characters.');
  }
  let place = null;
  if (visitLocation !== null && visitLocation !== undefined && String(visitLocation).trim() !== '') {
    if (typeof visitLocation !== 'string') fail(400, 'INVALID_VISIT_LOCATION', 'The visit location must be 160 characters or fewer.');
    place = visitLocation.trim();
    if (place.length > 160) fail(400, 'INVALID_VISIT_LOCATION', 'The visit location must be 160 characters or fewer.');
  }
  if (enabled && !name) fail(400, 'DISPLAY_NAME_REQUIRED', 'Set how messages name the lab before turning WhatsApp on.');

  const existing = await model.whatsappSender.findOne({ where: { labId } });
  const idsChanged = !existing || existing.phoneNumberId !== phoneId || existing.wabaId !== waba;

  // An ID another lab uses, or used, is taken even if Meta is down.
  if (idsChanged) {
    const clash = (await model.whatsappSender.findAll({})).find(row =>
      Number(row.labId) !== Number(labId) && (String(row.phoneNumberId) === phoneId || parsePrevious(row.previousPhoneNumberIds).includes(phoneId)));
    if (clash) fail(409, 'PHONE_NUMBER_IN_USE', 'Another lab is already using this number.');
  }

  if (!idsChanged) {
    // Only text changed, so no Meta call: a lab can be switched off while Meta is down.
    const row = await withSender(labId, existing, (current, transaction) =>
      current.update({ displayName: name, visitLocation: place, enabled }, { transaction }));
    await audit(actorId, 'updated WhatsApp sender', ['sender']);
    return senderShape(row);
  }

  let phoneNumbers;
  try {
    phoneNumbers = await client.listPhoneNumbers(waba);
  } catch (error) { metaFail(error); }
  const entry = (phoneNumbers || []).find(row => String(row.id) === phoneId);
  if (!entry) fail(400, 'NUMBER_NOT_IN_ACCOUNT', 'That phone number ID is not in this WhatsApp Business Account.');
  const phoneNumber = normalizeMetaNumber(entry.display_phone_number);
  if (!phoneNumber) fail(400, 'NUMBER_NOT_IN_ACCOUNT', 'That phone number ID is not in this WhatsApp Business Account.');

  const changes = {
    phoneNumberId: phoneId, wabaId: waba, phoneNumber,
    verifiedName: entry.verified_name ? String(entry.verified_name).slice(0, 160) : null,
    displayName: name, visitLocation: place, enabled,
  };
  if (existing && existing.phoneNumberId !== phoneId) {
    changes.previousPhoneNumberIds = [...new Set([...parsePrevious(existing.previousPhoneNumberIds), String(existing.phoneNumberId)])]
      .filter(id => id !== phoneId).join(',');
    changes.lastWebhookAt = null;
  }
  const row = await withSender(labId, existing, async (current, transaction) => {
    if (current && current.wabaId !== waba) {
      changes.lastWebhookAt = null;
      await model.whatsappTemplate.destroy({ where: { labId }, transaction });
    }
    return current ? current.update(changes, { transaction })
      : model.whatsappSender.create({ labId, ...changes, previousPhoneNumberIds: null, lastWebhookAt: null }, { transaction });
  });

  await audit(actorId, 'updated WhatsApp sender', ['sender']);
  return senderShape(row);
}

async function getTemplates(labId) {
  const sender = await model.whatsappSender.findOne({ where: { labId } });
  if (!sender) fail(409, 'SENDER_REQUIRED', 'Save the lab number first.');
  let templates;
  try {
    templates = await client.listTemplates(sender.wabaId);
  } catch (error) { metaFail(error); }
  return {
    templates: (templates || []).map(template => {
      const { header, body, footer } = extractParts(template);
      const { usable, problem } = analyzeTemplate(template);
      return {
        id: template.id, name: template.name, language: template.language, status: template.status,
        category: template.category, header: header ?? null, body: body ?? null, footer: footer ?? null, usable, problem,
      };
    }),
  };
}

async function saveTemplate({ labId, actorId, type, templateId }) {
  if (!BOOKING_TYPES.includes(type)) fail(400, 'TYPE_NOT_AVAILABLE', 'This kind of message cannot be set up here.');
  // IDs go straight into a Graph path, so only digits may be accepted.
  if (typeof templateId !== 'string' || !/^\d+$/.test(templateId.trim())) fail(400, 'TEMPLATE_NOT_USABLE', 'Choose a template first.');
  const sender = await model.whatsappSender.findOne({ where: { labId } });
  if (!sender) fail(409, 'SENDER_REQUIRED', 'Save the lab number first.');
  let templates;
  try {
    // Only templates in this lab's own WhatsApp Business Account count;
    // getTemplate by ID would trust any account's template.
    templates = await client.listTemplates(sender.wabaId);
  } catch (error) { metaFail(error); }
  const template = (templates || []).find(row => String(row.id) === templateId.trim());
  if (!template) fail(404, 'TEMPLATE_NOT_FOUND', 'That template was not found at Meta.');
  const { usable, problem } = analyzeTemplate(template, type);
  if (!usable) fail(400, 'TEMPLATE_NOT_USABLE', problem);
  const { header, body, footer } = extractParts(template);
  const values = {
    templateId: String(template.id), name: template.name, language: template.language, header: header ?? null, body: body ?? null,
    footer: footer ?? null, status: template.status, category: template.category, checkedAt: new Date(), editedBy: actorId,
  };
  const row = await withSender(labId, sender, async (_, transaction) => {
    const saved = await model.whatsappTemplate.findOne({ where: { labId, type }, transaction, lock: transaction.LOCK.UPDATE });
    return saved ? saved.update(values, { transaction }) : model.whatsappTemplate.create({ labId, type, ...values }, { transaction });
  });
  await audit(actorId, 'updated WhatsApp template', ['template']);
  return mappingFor(type, row);
}

async function deleteTemplate({ labId, actorId, type }) {
  if (!BOOKING_TYPES.includes(type)) fail(400, 'TYPE_NOT_AVAILABLE', 'This kind of message cannot be set up here.');
  const saved = await model.whatsappTemplate.findOne({ where: { labId, type } });
  if (saved) {
    await saved.destroy();
    await audit(actorId, 'reset WhatsApp template', ['template']);
  }
  return mappingFor(type, null);
}

module.exports = { getSettings, saveSender, getTemplates, saveTemplate, deleteTemplate, senderShape, mappingFor };
