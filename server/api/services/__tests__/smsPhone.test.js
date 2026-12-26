'use strict';

const { normalizeCanadianPhone, maskPhone } = require('../sms/phone');

const CANADIAN_AREA_CODES = [
  '204', '226', '236', '249', '250', '257', '263', '289', '306', '343',
  '354', '365', '367', '368', '382', '387', '403', '416', '418', '428',
  '431', '437', '438', '450', '468', '474', '506', '514', '519', '548',
  '579', '581', '584', '587', '604', '613', '639', '647', '672', '683',
  '705', '709', '742', '753', '778', '780', '782', '807', '819', '825',
  '867', '873', '879', '902', '905', '942',
];

test('accepts a 10-digit number and common separators', () => {
  expect(normalizeCanadianPhone('4165550101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('416-555-0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('416.555.0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('416 555 0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('(416) 555-0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('(416)555-0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('  416-555-0101  ')).toBe('+14165550101');
});

test('accepts an 11-digit number starting with 1 and a leading +', () => {
  expect(normalizeCanadianPhone('14165550101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('1-416-555-0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('1 (416) 555-0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('+14165550101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('+1 416 555 0101')).toBe('+14165550101');
  expect(normalizeCanadianPhone('+1 (416) 555-0101')).toBe('+14165550101');
});

test('accepts integer number input', () => {
  expect(normalizeCanadianPhone(4165550101)).toBe('+14165550101');
  expect(normalizeCanadianPhone(14165550101)).toBe('+14165550101');
});

test('accepts every allowlisted Canadian area code', () => {
  for (const area of CANADIAN_AREA_CODES) {
    expect(normalizeCanadianPhone(`${area}-555-0101`)).toBe(`+1${area}5550101`);
  }
});

test('rejects non-Canadian, US and toll-free area codes', () => {
  for (const area of ['800', '888', '877', '866', '855', '844', '833', '212', '310', '999', '123']) {
    expect(normalizeCanadianPhone(`${area}-555-0101`)).toBeNull();
  }
  expect(normalizeCanadianPhone('+44 20 5555 0101')).toBeNull();
});

test('rejects exchanges starting with 0 or 1 and exchanges ending in 11', () => {
  expect(normalizeCanadianPhone('416-055-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-155-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-211-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-411-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-511-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-911-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-212-0101')).toBe('+14162120101');
  expect(normalizeCanadianPhone('416-210-0101')).toBe('+14162100101');
});

test('rejects extensions, letters and extra or missing digits', () => {
  expect(normalizeCanadianPhone('416-555-0101 ext. 123')).toBeNull();
  expect(normalizeCanadianPhone('416-555-0101 x123')).toBeNull();
  expect(normalizeCanadianPhone('416-555-0101 #123')).toBeNull();
  expect(normalizeCanadianPhone('416-555-ABCD')).toBeNull();
  expect(normalizeCanadianPhone('416-555-01012')).toBeNull();
  expect(normalizeCanadianPhone('24165550101')).toBeNull();
  expect(normalizeCanadianPhone('416-555-010')).toBeNull();
  expect(normalizeCanadianPhone('555-0101')).toBeNull();
  expect(normalizeCanadianPhone('416-555-0101-9')).toBeNull();
  expect(normalizeCanadianPhone('++14165550101')).toBeNull();
  expect(normalizeCanadianPhone('(416 555-0101')).toBeNull();
  expect(normalizeCanadianPhone('(416555) 0101')).toBeNull();
});

test('rejects non-string and non-number input and non-integer numbers', () => {
  for (const value of [null, undefined, true, false, {}, [], '', '   ', NaN, Infinity, 416.5, -4165550101]) {
    expect(normalizeCanadianPhone(value)).toBeNull();
  }
});

test('maskPhone shows only the last four digits', () => {
  expect(maskPhone('+14165550101')).toBe('***-***-0101');
  expect(maskPhone('(416) 555-0199')).toBe('***-***-0199');
  expect(maskPhone(4165550101)).toBe('***-***-0101');
  expect(maskPhone('+14165550101')).not.toContain('416');
  expect(maskPhone('+14165550101')).not.toContain('555');
});

test('maskPhone hides everything when fewer than four digits are present', () => {
  expect(maskPhone(null)).toBe('***-***-****');
  expect(maskPhone(undefined)).toBe('***-***-****');
  expect(maskPhone('')).toBe('***-***-****');
  expect(maskPhone('12')).toBe('***-***-****');
});
