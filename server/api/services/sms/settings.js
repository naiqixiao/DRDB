'use strict';

const { Op } = require('sequelize');
const model = require('../../models/DRDB');
const audit = require('../settingsAudit');
const { normalizeCanadianPhone, maskPhone } = require('./phone');
const { renderTemplate, countSegments, lengthLevel, DEFAULT_TEMPLATES } = require('./templates');
const config = require('./config');
const { numbersOf, senderFor } = require('./senders');
const client = require('./twilioClient');
const { smsEnabled } = require('../communication/contactPolicy');
const { BOOKING_TYPES, sendTest } = require('./send');

const fail = (status, code, message) => {
  throw Object.assign(new Error(message), { status, code });
};

// Sample values only, used to check wording and count segments on the server.
const SAMPLE_VALUES = {
  lab: 'Example Lab',
  when: 'Mon, Jan 5 at 10:00 AM',
  where: 'Room 1',
};

function measure(type, body) {
  try {
    const rendered = renderTemplate(type, SAMPLE_VALUES, { body });
    const { segments } = countSegments(rendered);
    return { segments, level: lengthLevel(segments) };
  } catch {
    const { segments } = countSegments(String(body || ''));
    return { segments, level: lengthLevel(segments) };
  }
}

function templateShape(type, saved) {
  const body = saved ? saved.body : DEFAULT_TEMPLATES[type];
  return { type, body, version: saved ? saved.version : 0, isDefault: !saved, ...measure(type, body) };
}

function senderShape(row) {
  return {
    phoneNumber: row.phoneNumber,
    messagingServiceSid: row.messagingServiceSid ?? null,
    displayName: row.displayName ?? null,
    visitLocation: row.visitLocation ?? null,
    enabled: Boolean(row.enabled),
    lastSyncAt: row.lastSyncAt ?? null,
    syncError: row.syncError ?? null,
  };
}

async function getSettings(labId) {
  const [senderRow, savedTemplates, failureRows] = await Promise.all([
    model.smsSender.findOne({ where: { labId } }),
    model.smsTemplate.findAll({ where: { labId } }),
    model.smsMessage.findAll({
      where: { labId, direction: 'out', channel: 'sms', state: { [Op.in]: ['failed', 'undelivered', 'uncertain'] } },
      order: [['id', 'DESC']],
      limit: 20,
    }),
  ]);
  const byType = new Map(savedTemplates.map((row) => [row.type, row]));
  return {
    sender: senderRow ? senderShape(senderRow) : null,
    systemEnabled: smsEnabled(),
    providerReady: client.configured(),
    webhookReady: config.webhookReady(),
    testNumbers: config.testNumbers().map(maskPhone),
    templates: BOOKING_TYPES.map((type) => templateShape(type, byType.get(type) || null)),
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

async function saveSender({ labId, actorId, phoneNumber, messagingServiceSid, displayName, visitLocation, enabled }) {
  if (typeof enabled !== 'boolean') fail(400, 'INVALID_ENABLED', 'Enabled must be true or false.');

  let normalized = null;
  if (phoneNumber !== null && phoneNumber !== undefined && String(phoneNumber).trim() !== '') {
    normalized = normalizeCanadianPhone(phoneNumber);
    if (!normalized) fail(400, 'INVALID_PHONE_NUMBER', 'Enter a Canadian phone number.');
  }

  let sid = null;
  if (messagingServiceSid !== null && messagingServiceSid !== undefined && String(messagingServiceSid).trim() !== '') {
    if (typeof messagingServiceSid !== 'string' || !/^MG[0-9a-f]{32}$/i.test(messagingServiceSid.trim())) {
      fail(400, 'INVALID_MESSAGING_SERVICE', 'Enter a Messaging Service ID starting with MG, or leave it empty.');
    }
    sid = messagingServiceSid.trim();
  }

  let name = null;
  if (displayName !== null && displayName !== undefined && String(displayName).trim() !== '') {
    if (typeof displayName !== 'string') fail(400, 'INVALID_DISPLAY_NAME', 'How texts name the lab must be 2 to 80 characters.');
    name = displayName.trim();
    if (name.length < 2 || name.length > 80) fail(400, 'INVALID_DISPLAY_NAME', 'How texts name the lab must be 2 to 80 characters.');
  }

  let place = null;
  if (visitLocation !== null && visitLocation !== undefined && String(visitLocation).trim() !== '') {
    if (typeof visitLocation !== 'string') fail(400, 'INVALID_VISIT_LOCATION', 'The visit location must be 160 characters or fewer.');
    place = visitLocation.trim();
    if (place.length > 160) fail(400, 'INVALID_VISIT_LOCATION', 'The visit location must be 160 characters or fewer.');
  }

  if (enabled && !name) fail(400, 'DISPLAY_NAME_REQUIRED', 'Set how texts name the lab before turning texting on.');
  if (enabled && !normalized) fail(400, 'PHONE_NUMBER_REQUIRED', 'Set a phone number before turning texting on.');

  const existing = await model.smsSender.findOne({ where: { labId } });
  if (!normalized && !existing) fail(400, 'PHONE_NUMBER_REQUIRED', 'A phone number is required.');
  const phoneToUse = normalized || existing.phoneNumber;

  if (normalized && (!existing || existing.phoneNumber !== normalized)) {
    const clash = await senderFor(normalized);
    if (clash && Number(clash.labId) !== Number(labId)) fail(409, 'PHONE_NUMBER_IN_USE', 'Another lab is already using this number.');
  }

  const changes = { phoneNumber: phoneToUse, messagingServiceSid: sid, displayName: name, visitLocation: place, enabled };
  if (normalized && existing && existing.phoneNumber !== normalized) {
    // Keep listening on the old number: parents may still text STOP to it.
    changes.previousNumbers = numbersOf(existing).filter((number) => number !== normalized).join(',');
    changes.lastSyncAt = null;
    changes.syncCursor = null;
    changes.syncError = null;
  }

  let row;
  if (existing) row = await existing.update(changes);
  else row = await model.smsSender.create({ labId, ...changes, lastSyncAt: null, syncCursor: null, syncError: null });

  await audit(actorId, 'updated text messaging sender', ['sender']);
  return senderShape(row);
}

async function saveTemplate({ labId, actorId, type, body, version }) {
  if (!BOOKING_TYPES.includes(type)) fail(400, 'TYPE_NOT_AVAILABLE', 'This kind of text cannot be edited here.');
  if (typeof body !== 'string' || !body.trim()) fail(400, 'TEXT_REQUIRED', 'Write the text first.');
  if (!body.includes('{lab}')) fail(400, 'LAB_PLACEHOLDER_REQUIRED', 'Include {lab} so texts name the lab.');

  let rendered;
  try {
    // Rescheduling can happen after the original appointment time has been cleared.
    const timed = ['Confirmation', 'ScheduleUpdate', 'Reminder'].includes(type);
    rendered = renderTemplate(type, timed ? SAMPLE_VALUES : { ...SAMPLE_VALUES, when: null }, { body });
  } catch (error) {
    fail(400, error.code || 'INVALID_TEMPLATE', error.message);
  }
  const { segments } = countSegments(rendered);
  const level = lengthLevel(segments);
  if (level === 'refuse') fail(400, 'TEXT_TOO_LONG', 'This text is too long. Shorten it or send an email.');

  if (!Number.isInteger(version)) fail(400, 'VERSION_REQUIRED', 'A version is required.');
  const saved = await model.smsTemplate.findOne({ where: { labId, type } });
  const currentVersion = saved ? saved.version : 0;
  if (version !== currentVersion) fail(409, 'VERSION_CONFLICT', 'This wording was changed. Load it again before saving.');

  const values = { body, version: currentVersion + 1, editedBy: actorId, approvedAt: new Date() };
  const row = saved ? await saved.update(values) : await model.smsTemplate.create({ labId, type, ...values });

  await audit(actorId, 'updated text messaging template', ['template']);
  return { type, body: row.body, version: row.version, isDefault: false, segments, level };
}

async function deleteTemplate({ labId, actorId, type }) {
  if (!BOOKING_TYPES.includes(type)) fail(400, 'TYPE_NOT_AVAILABLE', 'This kind of text cannot be edited here.');
  const saved = await model.smsTemplate.findOne({ where: { labId, type } });
  if (saved) {
    await saved.destroy();
    await audit(actorId, 'reset text messaging template', ['template']);
  }
  return templateShape(type, null);
}

async function sendTestText({ labId, actorId, to, type, requestId }) {
  return sendTest({ labId, actorId, to, type, requestId });
}

module.exports = { getSettings, saveSender, saveTemplate, deleteTemplate, sendTestText };
