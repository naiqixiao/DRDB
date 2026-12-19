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

import { availabilityRequest, insertOfferMarker, offerMarker } from '../src/utils/offerEmail.js';

test("rescheduling replaces the default request once and keeps the greeting and signature", () => {
  const draft = `<p>Thanks!</p><p style="margin:0">${availabilityRequest}</p><p>Best,<br>Pat</p>`;
  const result = insertOfferMarker(draft);
  assert.equal(result, '<p>Thanks!</p>' + offerMarker + '<p>Best,<br>Pat</p>');
  assert.equal(insertOfferMarker(result), result);
});

test("rescheduling keeps a custom message and places the offer before the signature", () => {
  const draft = '<p>See you soon</p><p>Best,<br>Pat</p>';
  assert.equal(insertOfferMarker(draft), '<p>See you soon</p>' + offerMarker + '<p>Best,<br>Pat</p>');
});
