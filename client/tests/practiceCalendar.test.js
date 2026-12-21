import { test } from "node:test";
import assert from "node:assert/strict";
import { roomEvents, availability } from "../src/training/calendar.js";
import { practiceClient } from "../src/training/practiceClient.js";
function setup() {
  return {
    zone: "America/Toronto",
    busy: "2030-01-01T15:00:00Z",
    slots: ["2030-01-02T15:00:00Z", "2030-01-03T15:00:00Z", "2030-01-04T15:00:00Z"],
    done: {},
    studies: [{ id: 1, name: "Language", only: [], exclude: [], ages: [] }],
    staff: [{ id: 1, name: "Alex" }],
    families: [
      {
        id: 1,
        name: "Practice",
        notes: [],
        children: [{ name: "Lee", traits: [], history: [], dob: "2029-01-01" }]
      }
    ],
    visits: [
      { id: 1, familyId: 1, child: 0, studyId: 1, status: "TBD" },
      { id: 2, familyId: 1, child: 0, studyId: 1, status: "Confirmed", time: "2030-01-05T15:00:00Z" }
    ]
  };
}
test("offered hours become a single chosen hold, then one confirmed event", () => {
  const w = setup();
  w.awaiting = true;
  assert.equal(roomEvents(w).filter(e => e.kind === "offer").length, 3);
  w.awaiting = false;
  w.response = w.slots[1];
  const events = roomEvents(w);
  assert.equal(events.filter(e => e.kind === "offer").length, 1);
  assert.equal(availability(events, w.response, 2).state, "unavailable");
  assert.equal(availability(events, w.response, 1).state, "full");
  assert.equal(availability(events, w.slots[0], 2).state, "full");
  w.done.confirm = "done";
  Object.assign(w.visits[0], { time: w.response, status: "Confirmed", staffId: 1 });
  const booked = roomEvents(w).filter(e => e.visitId === 1);
  assert.equal(booked.length, 1);
  assert.equal(booked[0].staff, "Alex");
  assert.equal(booked[0].status, "Confirmed");
});
test("rescheduling moves the event and cancellation frees the room", async () => {
  const w = setup();
  const api = practiceClient({ profile: {}, read: () => w });
  const sync = async () => (await api.post("cal/appointments/2", {})).data;
  const initial = await sync();
  assert.equal(initial.eventId, "practice-visit-2");
  const oldTime = w.visits[1].time;
  w.visits[1].time = w.slots[0];
  assert.equal((await sync()).eventId, initial.eventId);
  assert.equal(availability(roomEvents(w), oldTime, 1).state, "full");
  assert.equal(availability(roomEvents(w), w.slots[0], 1).state, "unavailable");
  w.visits[1].status = "Cancelled";
  assert.equal((await sync()).eventId, null);
  assert.equal(availability(roomEvents(w), w.slots[0], 1).state, "full");
});
test("offer checks show overlapping events and allow adjacent slots in lab time", async () => {
  const api = practiceClient({ profile: {}, read: setup });
  const { data } = await api.post("schedule-offers/schedule/1/availability", {
    slots: ["2030-01-01T09:30", "2030-01-01T11:00", "2030-01-05T10:00"],
    durationMinutes: 60
  });
  assert.deepEqual(
    data.slots.map(s => s.state),
    ["unavailable", "full", "unavailable"]
  );
  assert.equal(data.slots[0].conflicts[0].kind, "calendar");
  assert.equal(data.slots[2].conflicts[0].title, "Language");
});
