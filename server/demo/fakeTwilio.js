'use strict';

// In-memory fake of the Twilio interface used by api/services/sms/twilioClient
// for the fake demo and for tests. Nothing here makes network calls and no
// Twilio credentials are involved. State lives only in this process.
//
// Outbound messages are created 'queued' and become 'delivered' when they
// are fetched. Inbound texts are 'received'. SIDs are unique fake Twilio
// style identifiers (SM followed by 32 hex characters).

const crypto = require('crypto');
const { maskPhone } = require('../api/services/sms/phone');

function smsError(code, message, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

function digitsKey(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function parseSince(since) {
  if (since == null) return null;
  if (since instanceof Date) return since.getTime();
  if (typeof since === 'number') return since;
  const parsed = Date.parse(String(since));
  return Number.isNaN(parsed) ? null : parsed;
}

function createFakeTwilio() {
  let store = [];
  const usedSids = new Set();
  const failedSids = new Set();
  const blockedNumbers = new Set();
  let failNext = false;

  function nextSid() {
    let sid;
    do {
      sid = `SM${crypto.randomBytes(16).toString('hex')}`;
    } while (usedSids.has(sid));
    usedSids.add(sid);
    return sid;
  }

  function clone(message) {
    return { ...message };
  }

  function requireFields(from, to, body) {
    if (!from || !to || typeof body !== 'string' || body.length === 0) {
      throw smsError('SMS_INVALID_MESSAGE', 'A text needs a sender, a recipient and a body.');
    }
  }

  function record({ from, to, body, direction, status, reference }) {
    const now = new Date().toISOString();
    const message = {
      sid: nextSid(),
      from,
      to,
      body,
      direction,
      status,
      reference: reference ?? null,
      errorCode: null,
      errorMessage: null,
      dateCreated: now,
      dateUpdated: now,
      dateSent: direction === 'inbound' ? now : null,
    };
    store.push(message);
    return message;
  }

  function isBlocked(to) {
    const key = digitsKey(to);
    if (!key) return false;
    const lastTen = key.slice(-10);
    for (const blocked of blockedNumbers) {
      if (blocked === key || blocked.slice(-10) === lastTen) return true;
    }
    return false;
  }

  async function sendMessage(message) {
    const { from, to, body, reference } = message || {};
    requireFields(from, to, body);
    if (isBlocked(to)) {
      throw smsError(
        21610,
        `Message to ${maskPhone(to)} is not allowed (error 21610).`,
        { errorCode: 21610, status: 400 },
      );
    }
    const created = record({ from, to, body, direction: 'outbound', status: 'queued', reference });
    if (failNext) {
      failNext = false;
      failedSids.add(created.sid);
    }
    return clone(created);
  }

  async function fetchMessage(sid) {
    const message = store.find((entry) => entry.sid === sid);
    if (!message) throw smsError('SMS_NOT_FOUND', 'SMS message not found.');
    if (message.direction === 'outbound' && message.status === 'queued') {
      if (failedSids.has(message.sid)) {
        message.status = 'failed';
        message.errorCode = 30008;
        message.errorMessage = 'Simulated delivery failure.';
      } else {
        message.status = 'delivered';
        message.dateSent = new Date().toISOString();
      }
      message.dateUpdated = new Date().toISOString();
    }
    return clone(message);
  }

  async function listMessages(filter) {
    const { to, from, since } = filter || {};
    const sinceTime = parseSince(since);
    return store
      .filter((message) => (to == null || message.to === to) &&
        (from == null || message.from === from) &&
        (sinceTime == null || Date.parse(message.dateCreated) >= sinceTime))
      .map(clone);
  }

  async function redactMessage(sid) {
    const message = store.find((entry) => entry.sid === sid);
    if (!message) throw smsError('SMS_NOT_FOUND', 'SMS message not found.');
    message.body = '';
  }

  function addInbound(input, second, third) {
    // Object form: addInbound({ from, to, body, reference }).
    // Positional form: addInbound(from, to, body).
    const { from, to, body, reference } =
      typeof input === 'string' ? { from: input, to: second, body: third } : (input || {});
    requireFields(from, to, body);
    return clone(record({ from, to, body, direction: 'inbound', status: 'received', reference }));
  }

  function simulateFailedDelivery(sid) {
    if (sid == null) {
      failNext = true;
      return { failed: 'next' };
    }
    const message = store.find((entry) => entry.sid === sid);
    if (!message) throw smsError('SMS_NOT_FOUND', 'SMS message not found.');
    failedSids.add(message.sid);
    message.status = 'failed';
    message.errorCode = 30008;
    message.errorMessage = 'Simulated delivery failure.';
    message.dateUpdated = new Date().toISOString();
    return clone(message);
  }

  function simulateError21610(input) {
    const number = typeof input === 'string'
      ? input
      : input?.phone ?? input?.to ?? input?.number ?? input?.from;
    if (!number || !digitsKey(number)) {
      throw smsError('SMS_INVALID_NUMBER', 'A phone number is required to simulate error 21610.');
    }
    blockedNumbers.add(digitsKey(number));
    return { phone: maskPhone(number), errorCode: 21610, blocked: true };
  }

  function reset() {
    store = [];
    usedSids.clear();
    failedSids.clear();
    blockedNumbers.clear();
    failNext = false;
    provider.messages = store;
  }

  const provider = {
    sendMessage,
    fetchMessage,
    listMessages,
    redactMessage,
    addInbound,
    simulateFailedDelivery,
    simulateError21610,
    reset,
    messages: store,
  };

  return provider;
}

// The singleton used by the demo installer. Tests that need isolation use
// createFakeTwilio() instead.
const fakeTwilio = createFakeTwilio();
fakeTwilio.createFakeTwilio = createFakeTwilio;

module.exports = fakeTwilio;
