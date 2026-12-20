import test from "node:test";
import assert from "node:assert/strict";
import { deliverDraft, groupDrafts, resolveSelection, selectionIsSaved } from "../src/utils/scheduleEmailDrafts.js";

const first = { id: 1, FK_Schedule: 11, FK_Child: 4, FK_Study: 7 };
const second = { id: 2, FK_Schedule: 12, FK_Child: 5, FK_Study: 8 };

test("mixed saves split by saved parent and isolate incomplete rows", () => {
  const drafts = groupDrafts([first, second, { ...first, id: 3 }, { id: 4 }, { FK_Schedule: 11 }]);
  assert.deepEqual(drafts.map(row => [row.key, row.appointments.length]), [["11", 2], ["12", 1], ["unsaved", 2]]);
  assert.equal(selectionIsSaved(11, [first, second]), false);
  assert.equal(selectionIsSaved(11, []), false);
  assert.equal(selectionIsSaved(11, [first, { FK_Schedule: 11 }]), false);
});

test("reload resolves a missing ID only within the saved parent, keeping the draft status", async () => {
  const pending = { FK_Child: 4, FK_Study: 7, status: "Interested" };
  const reload = async id => ({ id, Appointments: [first] });
  assert.deepEqual(await resolveSelection(11, [pending], reload), [{ ...first, status: "Interested" }]);
  assert.equal(await resolveSelection(12, [pending], reload), null);
  assert.equal(await resolveSelection(null, [pending], assert.fail), null);
  assert.equal(await resolveSelection(11, [pending], async () =>
    ({ id: 11, Appointments: [first, { ...first, id: 3 }] })), null);
});

test("switching drafts during a send preserves the original key and offer deadline", async () => {
  const drafts = groupDrafts([first, second]);
  let active = drafts[0];
  let finish;
  const composer = {
    scheduleId: 11, offerBlock: "offer", timeOffer: { scheduleId: 11, expiresAt: "Monday" },
    sendEmail: () => new Promise(resolve => { finish = resolve; }),
  };
  const pending = deliverDraft(active, composer);
  active = drafts[1];
  composer.timeOffer = null;
  finish(true);
  const receipt = await pending;
  assert.deepEqual(receipt, { key: "11", withOffer: true, expiresAt: "Monday" });
  assert.notEqual(receipt.key, active.key);
});

test("another draft's offer never triggers follow-up and failed sends have no receipt", async () => {
  const [draft] = groupDrafts([second]);
  const composer = {
    scheduleId: 12, offerBlock: "", timeOffer: { scheduleId: 11, expiresAt: "Monday" },
    sendEmail: async () => true,
  };
  assert.deepEqual(await deliverDraft(draft, composer), { key: "12", withOffer: false, expiresAt: undefined });
  assert.equal(await deliverDraft(draft, { ...composer, sendEmail: async () => false }), null);
  assert.equal(await deliverDraft(draft, { scheduleId: 11, sendEmail: assert.fail }), null);
});
