import test from 'node:test';
import assert from 'node:assert/strict';
import { offerInstructions } from '../src/utils/offerEmail.js';

for (const prefilled of [true, false]) {
  test(`offer instructions before choices (prefilled=${prefilled})`, () => {
    const list = '<ul><li>Monday</li></ul>';
    const html = offerInstructions(prefilled, list, '<a href="form">open the form</a>');
    const [before, after] = html.split(list);
    assert.match(before, /<strong style='color:#b91c1c'>Submit<\/strong>/);
    assert.equal(before.includes('Click the time that works best for you.'), prefilled);
    assert.match(after, /None of these times work/);
    assert.equal(html.match(/href="form"/g).length, 1);
  });
}
