'use strict';

// The only file that talks to Twilio. Every call returns the same message shape:
// { sid, from, to, body, direction: inbound|outbound, status, errorCode, dateCreated, dateSent, numMedia }.
// Whether a text may be sent is decided in send.js, never here.

const { maskPhone } = require('./phone');

const API = 'https://api.twilio.com';
const TIMEOUT_MS = 20000;
// An unsent text expires instead of arriving hours late.
const VALIDITY_SECONDS = 4 * 60 * 60;
// Nothing reached Twilio, so the send certainly did not happen.
const NOT_CONNECTED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

let fake = null;

function smsError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

const isDemo = () => /^DRDB_DEMO/i.test(process.env.DB_NAME || '');

function installProvider(candidate) {
  const demo = /^DRDB_DEMO(?:_[a-z0-9]+)*$/i.test(process.env.DB_NAME || '') &&
    !/^DRDB_DEMO_GOOGLE(?:_|$)/i.test(process.env.DB_NAME || '');
  if (process.env.NODE_ENV !== 'test' && !demo) {
    throw smsError('SMS_PROVIDER_REFUSED', 'A fake text provider may only be installed for a DRDB_DEMO database or in tests.');
  }
  if (['sendMessage', 'fetchMessage', 'listMessages'].some((name) => typeof candidate?.[name] !== 'function')) {
    throw smsError('SMS_PROVIDER_REFUSED', 'A text provider must implement sendMessage, fetchMessage and listMessages.');
  }
  fake = candidate;
  return fake;
}

function credentials() {
  const { TWILIO_ACCOUNT_SID: account, TWILIO_API_KEY: key, TWILIO_API_SECRET: secret } = process.env;
  // No demo ever reaches the real service, including the real-Google demo.
  return account && key && secret && !isDemo() ? { account, key, secret } : null;
}

const usingFake = () => Boolean(fake);
const configured = () => usingFake() || Boolean(credentials());

function requireCredentials() {
  const found = credentials();
  if (!found) throw smsError('SMS_DISABLED', 'Text messaging is not configured.', { definitive: true });
  return found;
}

/** `definitive` is true only when Twilio certainly did not accept the request. */
async function call(method, path, form) {
  const { key, secret } = requireCredentials();
  let response;
  let data;
  try {
    response = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await response.json();
  } catch (error) {
    const cause = error.cause?.code;
    throw smsError('SMS_UNREACHABLE', 'Twilio did not answer.', { definitive: NOT_CONNECTED.has(cause) });
  }
  if (!response.ok) {
    // Twilio's own message can contain the phone number, so only its code is kept.
    const refused = response.status >= 400 && response.status < 500 && response.status !== 408;
    throw smsError(data?.code || `HTTP_${response.status}`, `Twilio refused the request (${data?.code || response.status}).`,
      { definitive: refused, httpStatus: response.status });
  }
  return data;
}

const shape = (row) => ({
  sid: row.sid, from: row.from, to: row.to, body: row.body, status: row.status,
  direction: row.direction === 'inbound' ? 'inbound' : 'outbound',
  errorCode: row.error_code, numMedia: Number(row.num_media) || 0,
  dateCreated: row.date_created ? new Date(row.date_created).toISOString() : null,
  dateSent: row.date_sent ? new Date(row.date_sent).toISOString() : null,
});

const messages = () => `/2010-04-01/Accounts/${requireCredentials().account}/Messages`;
function messagePath(sid) {
  if (!/^(SM|MM)[0-9a-f]{32}$/i.test(sid || '')) throw smsError('SMS_NOT_FOUND', 'Invalid message ID.');
  return `${messages()}/${sid}.json`;
}

async function sendMessage(message) {
  try {
    if (fake) return await fake.sendMessage(message);
    const { from, to, body, statusCallback, messagingServiceSid } = message;
    return shape(await call('POST', `${messages()}.json`, {
      To: to, Body: body, ValidityPeriod: String(VALIDITY_SECONDS), From: from,
      ...(messagingServiceSid ? { MessagingServiceSid: messagingServiceSid } : {}),
      ...(statusCallback ? { StatusCallback: statusCallback } : {}),
    }));
  } catch (error) {
    // Never a body or a full number.
    if (message?.to != null) error.maskedTo = maskPhone(message.to);
    if (message?.from != null) error.maskedFrom = maskPhone(message.from);
    throw error;
  }
}

async function fetchMessage(sid) {
  return fake ? fake.fetchMessage(sid) : shape(await call('GET', messagePath(sid)));
}

/** Every message matching the filter. Throws rather than returning a partial list. */
async function listMessages(filter = {}) {
  if (fake) return fake.listMessages(filter);
  const { to, from, since } = filter;
  const query = new URLSearchParams({ PageSize: '200' });
  if (to) query.set('To', to);
  if (from) query.set('From', from);
  if (since) query.set('DateSent>', new Date(since).toISOString());
  const found = [];
  let path = `${messages()}.json?${query}`;
  for (let page = 0; path; page += 1) {
    if (page === 50) throw smsError('SMS_TOO_MANY', 'Too many messages to synchronize at once.');
    const data = await call('GET', path);
    found.push(...data.messages.map(shape));
    path = data.next_page_uri || null;
    if (path && !path.startsWith('/2010-04-01/')) throw smsError('SMS_UNREACHABLE', 'Unexpected answer from Twilio.');
  }
  return found;
}

/** Remove the text at Twilio. The rest of the record stays. */
async function redactMessage(sid) {
  if (fake) return fake.redactMessage?.(sid);
  return call('POST', messagePath(sid), { Body: '' });
}

module.exports = { sendMessage, fetchMessage, listMessages, redactMessage, installProvider, configured, usingFake };
