'use strict';

const MESSAGE_TYPES = [
  'Introduction',
  'Follow-up',
  'Confirmation',
  'ScheduleUpdate',
  'Reminder',
  'Reschedule',
  'cancelledReminder',
  'noShowReminder',
  'TimeOffer',
  'ThankYou',
];

const DEFAULT_TEMPLATES = {
  Introduction:
    '{lab}: We have a new research opportunity for your family. {textSummary} Interested? Reply here or call {phone}. Reply STOP to opt out.',
  'Follow-up':
    '{lab}: Still interested in our study? Reply with days that suit you. Reply STOP to opt out.',
  Confirmation: '{lab}: Your visit is booked for {when}. {where} Reply here with questions.',
  ScheduleUpdate: '{lab}: Your visit is now {when}. {where}',
  Reminder: '{lab}: A reminder of your visit tomorrow, {when}. {where} Reply if you need to change it.',
  Reschedule: "{lab}: We'd be happy to find a new time for your visit. Which days suit you?",
  cancelledReminder: "{lab}: We'd be happy to find a new time for your visit. Which days suit you?",
  noShowReminder: "{lab}: We'd be happy to find a new time for your visit. Which days suit you?",
  TimeOffer: '{lab}: Please pick a time for your visit by {deadline}: {formLink}',
  ThankYou: 'Thank you for visiting {lab}!',
};

const ALLOWED_PLACEHOLDERS = new Set([
  'lab',
  'phone',
  'textSummary',
  'when',
  'where',
  'deadline',
  'formLink',
]);

function smsError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function renderTemplate(type, values, options) {
  if (!MESSAGE_TYPES.includes(type)) {
    throw smsError('SMS_UNKNOWN_TYPE', `Unknown SMS message type: ${String(type)}`);
  }

  const wording =
    options && options.body != null ? String(options.body) : DEFAULT_TEMPLATES[type];

  // Validate every placeholder in the wording before substituting any value,
  // so an unknown placeholder is reported even if a value is also missing.
  const placeholderNames = [...wording.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]);
  for (const name of placeholderNames) {
    if (!ALLOWED_PLACEHOLDERS.has(name)) {
      throw smsError('SMS_UNKNOWN_PLACEHOLDER', `Unknown SMS placeholder: {${name}}`);
    }
  }

  const lookup = (name) => {
    const raw = values == null ? undefined : values[name];
    if (raw === undefined || raw === null) return '';
    return String(raw);
  };

  // Single pass over the original wording with a function replacer: inserted
  // values are literal, so '$&', '{lab}' and similar inside a value are never
  // re-expanded.
  const rendered = wording.replace(/\{([^{}]+)\}/g, (whole, name) => {
    const value = lookup(name);
    if (value.trim() === '') {
      if (name === 'where') return '';
      throw smsError('SMS_MISSING_VALUE', `Missing value for SMS placeholder: {${name}}`);
    }
    return value;
  });

  let result = rendered;
  const needsOptOut =
    Boolean(options && options.firstMessage) || type === 'Introduction' || type === 'Follow-up';
  if (needsOptOut && !/reply[-\s]+stop\b/i.test(result)) {
    result += ' Reply STOP to opt out.';
  }

  return toPlainText(result);
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  atilde: 'ã',
  auml: 'ä',
  aring: 'å',
  aelig: 'æ',
  ccedil: 'ç',
  egrave: 'è',
  eacute: 'é',
  ecirc: 'ê',
  euml: 'ë',
  igrave: 'ì',
  iacute: 'í',
  icirc: 'î',
  iuml: 'ï',
  ntilde: 'ñ',
  ograve: 'ò',
  oacute: 'ó',
  ocirc: 'ô',
  otilde: 'õ',
  ouml: 'ö',
  szlig: 'ß',
  ugrave: 'ù',
  uacute: 'ú',
  ucirc: 'û',
  uuml: 'ü',
  yacute: 'ý',
  yuml: 'ÿ',
  Agrave: 'À',
  Aacute: 'Á',
  Acirc: 'Â',
  Atilde: 'Ã',
  Auml: 'Ä',
  Aring: 'Å',
  AElig: 'Æ',
  Ccedil: 'Ç',
  Egrave: 'È',
  Eacute: 'É',
  Ecirc: 'Ê',
  Euml: 'Ë',
  Igrave: 'Ì',
  Iacute: 'Í',
  Icirc: 'Î',
  Iuml: 'Ï',
  Ntilde: 'Ñ',
  Ograve: 'Ò',
  Oacute: 'Ó',
  Ocirc: 'Ô',
  Otilde: 'Õ',
  Ouml: 'Ö',
  Ugrave: 'Ù',
  Uacute: 'Ú',
  Ucirc: 'Û',
  Uuml: 'Ü',
  Yacute: 'Ý',
};

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]+);/g, (whole, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)
      ? NAMED_ENTITIES[body]
      : whole;
  });
}

function toPlainText(text) {
  if (text === undefined || text === null) return '';
  let result = String(text);
  result = result.replace(/<!--[\s\S]*?-->/g, '');
  // A tag starts with '<' followed by a letter (or '/' then a letter). A bare
  // '<' such as in 'ages < 5' is not a tag and is kept.
  // Block tags separate words; inline tags do not.
  result = result.replace(/<\/?(?:p|div|br|li|ul|ol|h[1-6]|table|tr|td|th|blockquote)\b[^>]*>/gi, ' ');
  result = result.replace(/<\/?[A-Za-z][^>]*>/g, '');
  result = decodeEntities(result);
  result = result
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/ /g, ' ');
  return result.replace(/\s+/g, ' ').trim();
}

const GSM7_BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
);
const GSM7_EXTENSION = new Set(['^', '{', '}', '\\', '[', ']', '~', '|', '€', '\f']);

function packSegments(costs, singleCapacity, partCapacity) {
  const total = costs.reduce((sum, cost) => sum + cost, 0);
  if (total === 0) return 0;
  if (total <= singleCapacity) return 1;
  let segments = 1;
  let used = 0;
  for (const cost of costs) {
    if (cost > partCapacity - used) {
      segments += 1;
      used = cost;
    } else {
      used += cost;
    }
  }
  return segments;
}

function countSegments(text) {
  if (text === undefined || text === null) {
    return { encoding: 'GSM-7', units: 0, segments: 0 };
  }
  const value = String(text);
  if (value === '') {
    return { encoding: 'GSM-7', units: 0, segments: 0 };
  }

  let gsm = true;
  const gsmCosts = [];
  for (const char of value) {
    if (GSM7_BASIC.has(char)) gsmCosts.push(1);
    else if (GSM7_EXTENSION.has(char)) gsmCosts.push(2);
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    const units = gsmCosts.reduce((sum, cost) => sum + cost, 0);
    return { encoding: 'GSM-7', units, segments: packSegments(gsmCosts, 160, 153) };
  }

  // UCS-2: count UTF-16 code units, packing by code point so a surrogate
  // pair is never split across parts.
  const costs = [...value].map((char) => char.length);
  const units = costs.reduce((sum, cost) => sum + cost, 0);
  return { encoding: 'UCS-2', units, segments: packSegments(costs, 70, 67) };
}

function lengthLevel(segments) {
  const count = Number(segments);
  if (!Number.isFinite(count)) return 'refuse';
  if (count <= 2) return 'ok';
  if (count <= 4) return 'warn';
  return 'refuse';
}

module.exports = {
  MESSAGE_TYPES,
  DEFAULT_TEMPLATES,
  renderTemplate,
  toPlainText,
  countSegments,
  lengthLevel,
};
