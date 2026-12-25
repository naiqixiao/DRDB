import test from "node:test";
import assert from "node:assert/strict";
import { visibleSchedules, participationStats, timelineChildNames } from "./src/utils/familyTimeline.js";

test("totals and status counts include snapshots and exclude empty legacy schedules", () => {
  const live = { Status: "Confirmed", Completed: true, Appointments: [{}] };
  const snapshot = { Status: "Cancelled", SnapshotStudyId: 2, Appointments: [] };
  const hidden = { Status: "Rejected", Appointments: [] };
  const cards = visibleSchedules([live, hidden, snapshot]);
  assert.deepEqual(cards, [live, snapshot]);
  const stats = participationStats(cards);
  assert.equal(stats.Total, 2);
  assert.equal(stats.Completed, 1);
  assert.equal(stats.Confirmed, 0);
  assert.equal(stats.Cancelled, 1);
  assert.equal(stats.Rejected, 0);
  assert.equal(participationStats(visibleSchedules([hidden])).Total, 0);
  assert.deepEqual(visibleSchedules(null), []);
});

test("snapshot names tolerate null and missing children and preserve sibling labels", () => {
  const child = { id: 3, Name: null, IdWithinFamily: "B" };
  const schedule = { SnapshotChildId: "3", Family: { Children: [child] } };
  assert.equal(timelineChildNames(schedule), "");
  child.Name = "Sam Lee";
  assert.equal(timelineChildNames(schedule), "Sam (B)");
  schedule.Family.Children = [];
  assert.equal(timelineChildNames(schedule), "");
});

test("live appointments take precedence and repeated names appear once", () => {
  const app = { Child: { Name: "Kim Lee" } };
  assert.equal(timelineChildNames({
    Appointments: [app, app, { Child: null }],
    SnapshotChildId: 1, Family: { Children: [{ id: 1, Name: "Sam" }] },
  }), "Kim");
});
