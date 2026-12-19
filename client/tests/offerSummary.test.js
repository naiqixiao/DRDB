import test from "node:test";
import assert from "node:assert/strict";
import { offerLabel, prioritizeReplies } from "../src/utils/offerSummary.js";

test("distinguishes a chosen slot from a decline across summary versions", () => {
  const reply = { status: "responded", preferred: false };
  assert.equal(offerLabel(reply), "Family chose a time");
  assert.equal(offerLabel({ ...reply, selected: true }), "Family chose a time");
  assert.equal(offerLabel({ ...reply, selected: false }), "No times worked");
  assert.equal(offerLabel({ ...reply, preferred: true }), "Family suggested a time");
  assert.equal(offerLabel({ status: "responded" }), "Family responded");
  assert.equal(offerLabel({ status: "active" }), "Times offered");
});

test("new replies move above ordinary follow-ups when summaries refresh", () => {
  const rows = [8, 3, 6, 1].map(id => ({ id }));
  const summaries = {
    3: { status: "active" },
    6: { status: "responded", preferred: true, respondedAt: "2026-12-01T13:00:00Z" },
  };
  const order = () => prioritizeReplies(rows, summaries).map(row => row.id);
  assert.deepEqual(order(), [6, 8, 3, 1]);
  summaries[1] = { status: "responded", preferred: false, unseen: false, respondedAt: "2026-12-02T13:00:00Z" };
  assert.deepEqual(order(), [1, 6, 8, 3]);
  assert.deepEqual(rows.map(row => row.id), [8, 3, 6, 1]);
});
