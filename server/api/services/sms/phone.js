'use strict';

const CANADIAN_AREA_CODES = new Set([
  '204', '226', '236', '249', '250', '257', '263', '289', '306', '343',
  '354', '365', '367', '368', '382', '387', '403', '416', '418', '428',
  '431', '437', '438', '450', '468', '474', '506', '514', '519', '548',
  '579', '581', '584', '587', '604', '613', '639', '647', '672', '683',
  '705', '709', '742', '753', '778', '780', '782', '807', '819', '825',
  '867', '873', '879', '902', '905', '942',
]);

function normalizeCanadianPhone(value) {
  let text;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) return null;
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
    if (!text) return null;
  } else {
    return null;
  }

  // Only digits, spaces, dots, dashes, parentheses and a single leading '+'.
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  if (text.startsWith('+') && text.slice(1).includes('+')) return null;
  if (!text.startsWith('+') && text.includes('+')) return null;

  // Parentheses, when present, must enclose exactly the three-digit area code
  // and may follow only an optional leading country-code digit.
  const open = text.indexOf('(');
  const close = text.indexOf(')');
  if (open !== -1 || close !== -1) {
    if (open === -1 || close === -1 || close < open) return null;
    if (text.indexOf('(', open + 1) !== -1 || text.indexOf(')', close + 1) !== -1) return null;
    if (!/^\d{3}$/.test(text.slice(open + 1, close))) return null;
    const before = text.slice(0, open).replace(/[\s.+-]/g, '');
    if (before !== '' && before !== '1') return null;
  }

  const digits = text.replace(/\D/g, '');
  let national;
  if (digits.length === 10) {
    national = digits;
  } else if (digits.length === 11 && digits.startsWith('1')) {
    national = digits.slice(1);
  } else {
    return null;
  }

  const areaCode = national.slice(0, 3);
  const exchange = national.slice(3, 6);
  if (!CANADIAN_AREA_CODES.has(areaCode)) return null;
  if (!/^[2-9]/.test(exchange)) return null;
  if (exchange.slice(1) === '11') return null;

  return `+1${national}`;
}

function maskPhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return '***-***-****';
  }
  const digits = String(value).replace(/\D/g, '');
  if (digits.length < 4) return '***-***-****';
  return `***-***-${digits.slice(-4)}`;
}

module.exports = { normalizeCanadianPhone, maskPhone };
