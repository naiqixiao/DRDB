import test from "node:test";
import assert from "node:assert/strict";
import { practiceClient } from "../src/training/practiceClient.js";

function setup() {
  const writes = [];
  const child = { name: "Alex", traits: [], history: [], dob: "2025-04-04", eligibility: { 7: "" } };
  const workspace = {
    zone: "America/Toronto",
    studies: [{ id: 7, name: "Words", only: [], exclude: [], ages: [[0, 240]] }],
    staff: [{ name: "Sam", id: 4 }],
    families: [
      { id: 2, name: "Practice Words", children: [child], notes: [], target: 7 },
      { id: 3, name: "Taylor", children: [child], notes: [] }
    ],
    visits: [{ id: 1, familyId: 3, status: "TBD", studyId: 7, child: 0 }],
    done: {},
    slots: [],
    busy: "2030-12-10T15:00:00Z"
  };
  const api = practiceClient({
    profile: { lab: 1 },
    read: () => structuredClone(workspace),
    save: async input => writes.push(input)
  });
  return { api, writes };
}

test("practice searches project private data without mutating the workspace", async () => {
  const { api } = setup();
  const row = (await api.get("family/", { params: { NamePrimary: "words" } })).data.families[0];
  row.Children[0].Name = "edited";
  const result = (await api.get("child/", { params: { studyID: 7, minAge: 0, maxAge: 240 } })).data;
  assert.equal(result.children[0].Name, "Alex");
  assert.equal(result.children[0].Family.id, row.id);
  const { schedules } = (await api.get("schedule/", { params: { FamilyId: 3, Status: ["TBD"] } })).data;
  assert.equal(schedules[0].Appointments[0].Study.Experimenters[0].id, 4);
  assert.doesNotThrow(() => JSON.stringify(schedules));
});

test("unsupported writes fail locally and schedule changes only pass practice fields", async () => {
  const { api, writes } = setup();
  await assert.rejects(api.post("family/merge", {}));
  await assert.rejects(api.delete("family/"));
  await assert.rejects(api.post("user/signup", {}));
  assert.equal(writes.length, 0);
  await api.post("schedule/", {
    id: 1,
    FK_Family: 3,
    Status: "Confirmed",
    AppointmentTime: "2030-12-10T10:00",
    Appointments: [{ FK_Study: 7, FK_Child: 30, Experimenters: [4] }],
    User: { Email: "real@example.org" }
  });
  assert.equal(writes[0].action, "confirm");
  assert.equal(writes[0].time, "2030-12-10T15:00:00.000Z");
  assert.equal(writes[0].staffId, 4);
  assert.ok(!JSON.stringify(writes).includes("real@example.org"));
});

test("practice emails open the linked appointment and replies never forward delivery addresses", async () => {
  const writes = [];
  const w = {
    staff: [],
    studies: [],
    zone: "America/Toronto",
    done: {},
    slots: [],
    families: [
      {
        id: 5,
        name: "Practice",
        children: [{ name: "Alex", traits: [], history: [], dob: "2025-04-04" }],
        notes: []
      }
    ],
    visits: [{ id: 2, familyId: 5, status: "Confirmed", child: 0 }],
    inbox: [
      {
        id: 2,
        status: "new",
        task: "move",
        lastReplyAt: "2026-12-01T16:00:00Z",
        messages: [{ from: "parent", text: "Can we reschedule?", at: "2026-12-01T16:00:00Z" }]
      }
    ]
  };
  const client = practiceClient({
    read: () => w,
    profile: { userID: 1 },
    save: async input => writes.push(input)
  });
  const root = "family-email-replies";
  const queue = (await client.get(root)).data;
  assert.equal(queue.bookings.length, 1);
  const preview = (await client.get(root + "/2/preview")).data;
  assert.equal(preview.text, "Can we reschedule?");
  assert.equal((await client.get(root + "/2/schedule")).data.Family.id, 5);
  await client.post(root + "/2/reply", {
    recipient: "outside@example.org",
    text: "We can move it",
    afterSend: "in-progress",
    replyId: preview.replyId
  });
  assert.deepEqual(writes, [
    {
      action: "mail",
      op: "reply",
      visitId: 2,
      message: "We can move it",
      afterSend: "in-progress",
      lastReplyAt: preview.replyId
    }
  ]);
  await assert.rejects(client.get(root + "/9/schedule"));
});
