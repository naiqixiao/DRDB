'use strict';

const {
  MESSAGE_TYPES,
  DEFAULT_TEMPLATES,
  renderTemplate,
  toPlainText,
  countSegments,
  lengthLevel,
} = require('../sms/templates');

test('MESSAGE_TYPES are exactly the email types used for purposes', () => {
  expect(MESSAGE_TYPES).toEqual([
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
  ]);
});

test('DEFAULT_TEMPLATES use the plan wording exactly', () => {
  expect(DEFAULT_TEMPLATES).toEqual({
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
  });
});

test('renderTemplate renders defaults and a body override', () => {
  expect(
    renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00', where: 'Room 1' }),
  ).toBe('Example Lab: Your visit is booked for Tue 10:00. Room 1 Reply here with questions.');
  expect(
    renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00' }, { body: 'Hi {lab}, see you {when}.' }),
  ).toBe('Hi Example Lab, see you Tue 10:00.');
  expect(renderTemplate('ThankYou', { lab: 'Example Lab' })).toBe('Thank you for visiting Example Lab!');
});

test('renderTemplate throws SMS_UNKNOWN_TYPE for an unknown type', () => {
  expect(() => renderTemplate('Unknown', { lab: 'Example Lab' })).toThrow(
    expect.objectContaining({ code: 'SMS_UNKNOWN_TYPE' }),
  );
});

test('renderTemplate throws SMS_UNKNOWN_PLACEHOLDER for placeholders outside the allowlist', () => {
  expect(() =>
    renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00' }, { body: '{lab} {bogus}' }),
  ).toThrow(expect.objectContaining({ code: 'SMS_UNKNOWN_PLACEHOLDER' }));
  expect(() =>
    renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00' }, { body: '{LAB}' }),
  ).toThrow(expect.objectContaining({ code: 'SMS_UNKNOWN_PLACEHOLDER' }));
});

test('renderTemplate throws SMS_MISSING_VALUE for empty used placeholders', () => {
  expect(() => renderTemplate('Confirmation', { when: 'Tue 10:00' })).toThrow(
    expect.objectContaining({ code: 'SMS_MISSING_VALUE' }),
  );
  expect(() => renderTemplate('Confirmation', { lab: '', when: 'Tue 10:00' })).toThrow(
    expect.objectContaining({ code: 'SMS_MISSING_VALUE' }),
  );
  expect(() => renderTemplate('Confirmation', { lab: 'Example Lab', when: '   ' })).toThrow(
    expect.objectContaining({ code: 'SMS_MISSING_VALUE' }),
  );
  expect(() => renderTemplate('TimeOffer', { lab: 'Example Lab', deadline: 'Fri' })).toThrow(
    expect.objectContaining({ code: 'SMS_MISSING_VALUE' }),
  );
});

test('an empty {where} is removed cleanly without a double space', () => {
  expect(renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00', where: '' })).toBe(
    'Example Lab: Your visit is booked for Tue 10:00. Reply here with questions.',
  );
  expect(renderTemplate('ScheduleUpdate', { lab: 'Example Lab', when: 'Wed 11:00' })).toBe(
    'Example Lab: Your visit is now Wed 11:00.',
  );
  expect(renderTemplate('Reminder', { lab: 'Example Lab', when: 'Tue 10:00', where: '  ' })).toBe(
    'Example Lab: A reminder of your visit tomorrow, Tue 10:00. Reply if you need to change it.',
  );
});

test('values are inserted literally, including $ patterns and braces', () => {
  expect(
    renderTemplate('Introduction', {
      lab: 'Example Lab',
      textSummary: '$& {lab} $$ $`',
      phone: '555-0101',
    }),
  ).toContain('$& {lab} $$ $` Interested?');
  expect(
    renderTemplate('Confirmation', { lab: 'Example Lab', when: '{lab} $&', where: 'Room 1' }),
  ).toContain('{lab} $&');
});

test('STOP is appended for first messages and invitations, never duplicated', () => {
  expect(renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00' }, { firstMessage: true })).toContain(
    ' Reply STOP to opt out.',
  );
  expect(renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00' })).not.toContain('STOP');
  expect(renderTemplate('Confirmation', { lab: 'Example Lab', when: 'Tue 10:00' }, { firstMessage: false })).not.toContain(
    'STOP',
  );
  const introduction = renderTemplate('Introduction', {
    lab: 'Example Lab',
    textSummary: 'A visit.',
    phone: '555-0101',
  });
  expect(introduction.match(/Reply STOP to opt out\./g)).toHaveLength(1);
  const followUp = renderTemplate('Follow-up', { lab: 'Example Lab' });
  expect(followUp.match(/Reply STOP to opt out\./g)).toHaveLength(1);
  expect(
    renderTemplate('Reminder', { lab: 'Example Lab', when: 'Tue 10:00' }, { body: 'Hi {lab}. Reply STOP to opt out.' }),
  ).not.toContain('Reply STOP to opt out. Reply STOP');
  expect(
    renderTemplate('Reminder', { lab: 'Example Lab', when: 'Tue 10:00' }, { body: 'Hi {lab}. reply stop please.', firstMessage: true }),
  ).not.toContain('Reply STOP to opt out.');
});

test('renderTemplate returns plain text', () => {
  expect(
    renderTemplate('Confirmation', { lab: '<b>Example</b> Lab', when: 'Tue – 10:00', where: 'Room “1”' }),
  ).toBe('Example Lab: Your visit is booked for Tue - 10:00. Room "1" Reply here with questions.');
});

test('toPlainText strips tags but keeps a bare < and decodes entities', () => {
  expect(toPlainText('<p>ages < 5 &amp; <b>ready</b></p>')).toBe('ages < 5 & ready');
  expect(toPlainText('a &lt; b &gt; c &quot;d&quot; &#39;e&#39; &nbsp; f')).toBe('a < b > c "d" \'e\' f');
  expect(toPlainText('&#65;&#x42; &eacute;')).toBe('AB é');
  expect(toPlainText('unknown &madeup; stays')).toBe('unknown &madeup; stays');
});

test('toPlainText converts curly quotes, dashes, ellipsis and NBSP, keeping accents', () => {
  expect(toPlainText('“café” – ‘naïve’ — …')).toBe('"café" - \'naïve\' - ...');
  expect(toPlainText('Renée ê ç')).toBe('Renée ê ç');
  expect(toPlainText('  lots   of\t whitespace\n ')).toBe('lots of whitespace');
  expect(toPlainText(null)).toBe('');
  expect(toPlainText(undefined)).toBe('');
});

test('countSegments handles empty text and GSM-7 boundaries 160/161 and 306/307', () => {
  expect(countSegments('')).toEqual({ encoding: 'GSM-7', units: 0, segments: 0 });
  expect(countSegments('a'.repeat(160))).toEqual({ encoding: 'GSM-7', units: 160, segments: 1 });
  expect(countSegments('a'.repeat(161))).toEqual({ encoding: 'GSM-7', units: 161, segments: 2 });
  expect(countSegments('a'.repeat(306))).toEqual({ encoding: 'GSM-7', units: 306, segments: 2 });
  expect(countSegments('a'.repeat(307))).toEqual({ encoding: 'GSM-7', units: 307, segments: 3 });
});

test('countSegments charges extension characters as two units', () => {
  expect(countSegments('^')).toEqual({ encoding: 'GSM-7', units: 2, segments: 1 });
  expect(countSegments('€'.repeat(80))).toEqual({ encoding: 'GSM-7', units: 160, segments: 1 });
  expect(countSegments('€'.repeat(81))).toEqual({ encoding: 'GSM-7', units: 162, segments: 2 });
  expect(countSegments('{\f}')).toEqual({ encoding: 'GSM-7', units: 6, segments: 1 });
});

test('an extension character on the part boundary is never split', () => {
  expect(countSegments(`${'a'.repeat(152)}^${'a'.repeat(152)}`)).toEqual({
    encoding: 'GSM-7',
    units: 306,
    segments: 3,
  });
});

test('countSegments handles UCS-2 boundary 70/71 and lowercase ç forcing UCS-2', () => {
  expect(countSegments('ç')).toEqual({ encoding: 'UCS-2', units: 1, segments: 1 });
  expect(countSegments('Ç')).toEqual({ encoding: 'GSM-7', units: 1, segments: 1 });
  expect(countSegments('ê')).toEqual({ encoding: 'UCS-2', units: 1, segments: 1 });
  expect(countSegments('ç'.repeat(70))).toEqual({ encoding: 'UCS-2', units: 70, segments: 1 });
  expect(countSegments('ç'.repeat(71))).toEqual({ encoding: 'UCS-2', units: 71, segments: 2 });
  expect(countSegments('ç'.repeat(134))).toEqual({ encoding: 'UCS-2', units: 134, segments: 2 });
  expect(countSegments('ç'.repeat(135))).toEqual({ encoding: 'UCS-2', units: 135, segments: 3 });
});

test('an emoji on the UCS-2 part boundary is never split across parts', () => {
  expect(countSegments('😀')).toEqual({ encoding: 'UCS-2', units: 2, segments: 1 });
  expect(countSegments(`${'a'.repeat(66)}😀${'a'.repeat(66)}`)).toEqual({
    encoding: 'UCS-2',
    units: 134,
    segments: 3,
  });
});

test('lengthLevel classifies segment counts', () => {
  expect(lengthLevel(0)).toBe('ok');
  expect(lengthLevel(1)).toBe('ok');
  expect(lengthLevel(2)).toBe('ok');
  expect(lengthLevel(3)).toBe('warn');
  expect(lengthLevel(4)).toBe('warn');
  expect(lengthLevel(5)).toBe('refuse');
  expect(lengthLevel(10)).toBe('refuse');
});

test('paragraphs and line breaks keep words apart, inline tags do not', () => {
  const { toPlainText } = require('../sms/templates');
  expect(toPlainText('<p>Hi</p><p>there<br>every<b>one</b></p>')).toBe('Hi there everyone');
});
