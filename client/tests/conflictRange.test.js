import test from 'node:test';
import assert from 'node:assert/strict';
import { conflictRange } from '../src/utils/conflictRange.js';

for (const [name, start, end, expected] of [
  ['noon', '2027-01-05T16:30Z', '2027-01-05T17:30Z', '11:30 AM–12:30 PM'],
  ['overnight', '2027-01-06T04:30Z', '2027-01-06T05:30Z', 'Jan 5, 11:30 PM–Jan 6, 12:30 AM'],
  ['clock change', '2027-11-07T05:30Z', '2027-11-07T06:30Z', '1:30 AM EDT–1:30 AM EST'],
]) {
  test(name, () => assert.equal(conflictRange({ start, end }, 'America/Toronto'), expected));
}
