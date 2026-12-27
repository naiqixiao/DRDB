'use strict';

// The only file that talks to Meta's WhatsApp Cloud API. Every call returns
// Meta's own shape for reads and { id, status: 'accepted' } for sends.
// Whether a message may be sent is decided in the settings/preview code,
// never here. The token goes in the Authorization header, never a URL,
// and Meta's own message, the token and full numbers never reach an error.

const TIMEOUT_MS = 20000;
// Nothing reached Meta, so the send certainly did not happen.
const NOT_CONNECTED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

let fake = null;

function whatsappError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

const isDemo = () => /^DRDB_DEMO/i.test(process.env.DB_NAME || '');
const graphVersion = () => (process.env.WHATSAPP_GRAPH_VERSION || '').trim() || 'v27.0';
const API = () => `https://graph.facebook.com/${graphVersion()}`;

function installProvider(candidate) {
  const demo = /^DRDB_DEMO(?:_[a-z0-9]+)*$/i.test(process.env.DB_NAME || '') &&
    !/^DRDB_DEMO_GOOGLE(?:_|$)/i.test(process.env.DB_NAME || '');
  if (process.env.NODE_ENV !== 'test' && !demo) {
    throw whatsappError('WHATSAPP_PROVIDER_REFUSED', 'A fake WhatsApp provider may only be installed for a DRDB_DEMO database or in tests.');
  }
  const methods = ['listPhoneNumbers', 'listTemplates', 'getTemplate', 'sendTemplate', 'sendText'];
  if (methods.some((name) => typeof candidate?.[name] !== 'function')) {
    throw whatsappError('WHATSAPP_PROVIDER_REFUSED', 'A WhatsApp provider must implement listPhoneNumbers, listTemplates, getTemplate, sendTemplate and sendText.');
  }
  fake = candidate;
  return fake;
}

function credentials() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  // No demo ever reaches the real service, including the real-Google demo.
  return token && !isDemo() ? { token } : null;
}

const usingFake = () => Boolean(fake);
const configured = () => usingFake() || Boolean(credentials());

function requireCredentials() {
  const found = credentials();
  if (!found) throw whatsappError('WHATSAPP_DISABLED', 'WhatsApp is not configured.', { definitive: true });
  return found;
}

/** `definitive` is true only when Meta certainly did not accept the request. */
async function call(method, path, body) {
  const { token } = requireCredentials();
  let response;
  let data = null;
  try {
    response = await fetch(`${API()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await response.json().catch(() => null);
  } catch (error) {
    const cause = error.cause?.code;
    throw whatsappError('META_UNREACHABLE', 'Meta did not answer.', { definitive: NOT_CONNECTED.has(cause) });
  }
  if (!response.ok) {
    // Meta's own message can contain personal data, so only its code is kept.
    const metaCode = typeof data?.error?.code === 'number' ? data.error.code : null;
    const refused = response.status >= 400 && response.status < 500 && response.status !== 408;
    throw whatsappError('META_REFUSED', `Meta refused the request (${metaCode ?? response.status}).`,
      { definitive: refused, httpStatus: response.status, ...(metaCode != null ? { metaCode } : {}) });
  }
  return data;
}

const TEMPLATE_FIELDS = 'id,name,language,status,category,parameter_format,components';

/** IDs go straight into a Graph path, so only digits may ever be sent there. */
function requireMetaId(value, label) {
  if (!/^\d+$/.test(String(value ?? ''))) {
    throw whatsappError('INVALID_META_ID', `${label} must be a numeric Meta ID.`, { definitive: true });
  }
  return String(value);
}

async function listPhoneNumbers(wabaId) {
  requireMetaId(wabaId, 'WhatsApp Business Account ID');
  if (fake) return fake.listPhoneNumbers(wabaId);
  return listPages(`/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name`);
}

async function listTemplates(wabaId) {
  requireMetaId(wabaId, 'WhatsApp Business Account ID');
  if (fake) return fake.listTemplates(wabaId);
  return listPages(`/${wabaId}/message_templates?fields=${TEMPLATE_FIELDS}&limit=100`);
}

async function listPages(path) {
  const found = [];
  let after = null;
  for (let page = 0; ; page += 1) {
    if (page === 50) throw whatsappError('WHATSAPP_TOO_MANY_PAGES', 'Too many result pages from Meta.');
    const data = await call('GET', after ? `${path}&after=${encodeURIComponent(after)}` : path);
    found.push(...(Array.isArray(data?.data) ? data.data : []));
    // Meta also returns a cursor on the last page, so only paging.next
    // proves there is another page. Build the next request from the
    // cursor, never from the paging.next URL, which may be signed.
    if (!data?.paging?.next) return found;
    after = data?.paging?.cursors?.after || null;
    if (!after) throw whatsappError('META_UNREACHABLE', 'Meta did not return a paging cursor.', { definitive: false });
  }
}

async function getTemplate(templateId) {
  requireMetaId(templateId, 'Template ID');
  if (fake) return fake.getTemplate(templateId);
  return call('GET', `/${templateId}?fields=${TEMPLATE_FIELDS}`);
}

const toE164 = (to) => {
  const text = String(to ?? '');
  return text.startsWith('+') ? text : `+${text.replace(/\D/g, '')}`;
};

/** An OK answer without a message id does not prove Meta accepted anything. */
function accepted(data) {
  const id = data?.messages?.[0]?.id;
  if (typeof id !== 'string' || !id) {
    throw whatsappError('META_UNREACHABLE', 'Meta did not confirm the message.', { definitive: false });
  }
  return { id, status: 'accepted' };
}

async function sendTemplate({ phoneNumberId, to, name, language, parameters, reference }) {
  requireMetaId(phoneNumberId, 'Phone number ID');
  if (fake) return fake.sendTemplate({ phoneNumberId, to, name, language, parameters, reference });
  const components = Array.isArray(parameters) && parameters.length ? [{
    type: 'body',
    parameters: parameters.map(({ name: parameterName, value }) => ({ type: 'text', parameter_name: parameterName, text: value })),
  }] : [];
  const data = await call('POST', `/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toE164(to),
    type: 'template',
    template: { name, language: { code: language }, ...(components.length ? { components } : {}) },
    ...(reference ? { biz_opaque_callback_data: reference } : {}),
  });
  return accepted(data);
}

async function sendText({ phoneNumberId, to, body, reference }) {
  requireMetaId(phoneNumberId, 'Phone number ID');
  if (fake) return fake.sendText({ phoneNumberId, to, body, reference });
  const data = await call('POST', `/${phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toE164(to),
    type: 'text',
    text: { preview_url: false, body },
    ...(reference ? { biz_opaque_callback_data: reference } : {}),
  });
  return accepted(data);
}

module.exports = {
  listPhoneNumbers, listTemplates, getTemplate, sendTemplate, sendText,
  installProvider, configured, usingFake, graphVersion,
};
