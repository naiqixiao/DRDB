import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { countSavedReplies, startReplyChecks } from "../src/utils/replyChecks.js";

test("checks on entry, retries after five minutes and stops when leaving", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const results = [];
  let attempts = 0;
  const { stop } = startReplyChecks(async () => {
    if (++attempts === 1) throw new Error("offline");
    return true;
  }, complete => results.push(complete));
  await flush();
  assert.deepEqual(results, [false]);
  t.mock.timers.tick(299999);
  assert.equal(attempts, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(results, [false, true]);
  stop();
  t.mock.timers.tick(300000);
  assert.equal(attempts, 2);
});

test("slow checks never overlap or update a page that has been left", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let resolve;
  let attempts = 0;
  const { stop } = startReplyChecks(() => {
    attempts++;
    return new Promise(done => { resolve = done; });
  }, () => assert.fail("unmounted page refreshed"));
  t.mock.timers.tick(300000);
  assert.equal(attempts, 1);
  stop();
  resolve(true);
  await flush();
});

test("saved replies appear without clicking Follow-ups and refresh across pages", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const counts = [];
  const schedule = {
    async searchFollowUps({ offset, trainingMode }) {
      assert.equal(trainingMode, false);
      return { data: { schedules: [{ id: offset + 1 }], pagination: { hasMore: offset === 0 } } };
    },
  };
  const statuses = { 1: { status: "active" }, 2: { status: "responded", unseen: false } };
  const offers = { async summaries() { return { data: statuses }; } };
  const { stop } = startReplyChecks(async () => "unsupported", async () => {
    counts.push(await countSavedReplies(schedule, offers, false, () => true));
  });
  await flush();
  assert.deepEqual(counts, [1]);
  statuses[1].status = "responded";
  t.mock.timers.tick(300000);
  await flush();
  assert.deepEqual(counts, [1, 2]);
  stop();
});

test("switching modes discards an unfinished count", async () => {
  let current = true;
  const schedule = { async searchFollowUps() {
    current = false;
    return { data: { schedules: [{ id: 1 }] } };
  } };
  assert.equal(await countSavedReplies(schedule, {}, true, () => current), undefined);
});

test("manual refresh checks immediately, shares the timer guard and preserves the five-minute cadence", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const results = [];
  let calls = 0;
  const checks = startReplyChecks(async () => ++calls !== 2, complete => results.push(complete));
  await flush();
  t.mock.timers.tick(60000);
  await Promise.all([checks.refresh(), checks.refresh()]);
  assert.deepEqual(results, [true, false]);
  t.mock.timers.tick(240000);
  await flush();
  assert.deepEqual(results, [true, false, true]);
  checks.stop();
  await checks.refresh();
  assert.equal(calls, 3);
});
