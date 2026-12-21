const { randomUUID } = require("crypto");
jest.mock("../api/models/DRDB", () => ({
  personnel: { findByPk: jest.fn(), findAll: jest.fn() },
  study: { findAll: jest.fn() },
  trainingVerification: { destroy: jest.fn() },
  trainingResult: { create: jest.fn() },
  trainingSession: { findOne: jest.fn(), create: jest.fn(), findAll: jest.fn() },
  sequelize: { transaction: jest.fn(fn => fn({ LOCK: { UPDATE: "UPDATE" } })) }
}));
jest.mock("../api/services/timezoneService", () => ({ getEffectiveTimezone: async () => "America/Toronto" }));
jest.mock("../api/services/training/account", () => ({
  configured: jest.fn(),
  connection: jest.fn(),
  consume: jest.fn(),
  deliver: jest.fn()
}));
jest.mock("../api/services/googleFormsOffer", () => ({
  createOfferForm: jest.fn(),
  listResponses: jest.fn(),
  closeForm: jest.fn(),
  trashForm: jest.fn()
}));
const workspace = require("../api/services/training/workspace");
const db = require("../api/models/DRDB");
const account = require("../api/services/training/account");
const forms = require("../api/services/googleFormsOffer");
const user = { id: 4, FK_Lab: 1 };
const other = { id: 5, FK_Lab: 1 };
const recipient = "trainee@example.org";
const email = "training@example.org";
const auth = { request: jest.fn() };
let rows, labels;
beforeEach(() => {
  jest.clearAllMocks();
  rows = [];
  db.personnel.findByPk.mockResolvedValue({ ...user, Active: 1 });
  db.personnel.findAll.mockResolvedValue([{ id: 4, Name: "Trainee" }]);
  db.study.findAll.mockResolvedValue([
    {
      toJSON: () => ({
        id: 8,
        StudyName: "Words",
        StudyType: "Online",
        AgeGroups: [{ MinAge: 4, MaxAge: 16 }],
        ParticipationRules: [
          { operator: "ALL", studyIds: [5] },
          { operator: "NONE", studyIds: [6] }
        ]
      })
    }
  ]);
  db.trainingSession.findAll.mockImplementation(async ({ where }) =>
    rows.filter(row =>
      where.status === "closed" ? row.status === "closed" && row.googleAccountId : row.status !== "closed"
    )
  );
  db.trainingSession.findOne.mockImplementation(async ({ where }) => {
    const row = rows.find(r => Object.entries(where).every(([k, v]) => r[k] === v));
    if (!row) return null;
    return {
      ...structuredClone(row),
      set(k, v) {
        if (typeof k === "string") this[k] = v;
        else Object.assign(this, k);
      },
      changed() {},
      async save() {
        const { changed, set, save, ...data } = this;
        Object.assign(row, structuredClone(data));
      }
    };
  });
  db.trainingSession.create.mockImplementation(async data => {
    const row = { ...data, id: rows.length + 1, updatedAt: new Date() };
    rows.push(row);
    return row;
  });
  account.consume.mockReturnValue({
    simulatedEmail: recipient,
    googleAccountId: email,
    emailVerifiedAt: new Date()
  });
  account.connection.mockResolvedValue({ email, auth });
  auth.request.mockResolvedValue({ data: { id: "training-calendar" } });
  forms.createOfferForm.mockImplementation(async (auth, choices, register) => {
    labels = choices;
    await register("practice-form");
    return {
      formId: "practice-form",
      choiceQuestionId: "q1",
      responderUrl: "https://docs.google.com/forms/123"
    };
  });
});
const start = async (level = "basic", person = user) =>
  (await workspace.start(person, { level, operationId: randomUUID() })).session;
const act = async (session, action, input = {}) =>
  (await workspace.mutate(user, session.id, { revision: session.workspace?.revision, action, ...input }))
    .session;
const later = days => new Date(Date.now() + days * 86400000).toISOString();

test("basic mode works without studies, skips Google, and resets without touching a second owner", async () => {
  db.study.findAll.mockResolvedValue([]);
  let a = await start();
  const b = await start("basic", other);
  expect(a.workspace.visits).toEqual([]);
  await expect(act(b, "note", { familyId: 1, note: "cross" })).rejects.toMatchObject({ status: 409 });
  a = await act(a, "note", { familyId: 1, note: "hello" });
  expect(a.workspace.done.history).toBeTruthy();
  a = await act(a, "pause");
  expect(a.workspace).toBeNull();
  a = await act(a, "resume");
  const request = { operationId: randomUUID() };
  const reset = await act(a, "reset", request);
  expect(reset.id).not.toBe(a.id);
  expect(reset.workspace.done).toEqual({});
  expect((await act(a, "reset", request)).id).toBe(reset.id);
  expect(await act(reset, "end")).toBeNull();
  expect((await workspace.status(other)).session).toEqual(b);
  expect(account.connection).not.toHaveBeenCalled();
});

test("exercises use age, prerequisites and exclusions, reject stale or duplicate actions", async () => {
  const s = await start();
  const w = s.workspace;
  expect(w.done).toEqual({});
  expect(w.families.find(f => f.name === "Practice Elm").children[0].eligibility[8]).toMatch(/exclusion/);
  expect(w.families.find(f => f.name === "Practice Oak").children[0].eligibility[8]).toMatch(/age/);
  const selection = {
    note: "Left message",
    familyId: w.families.find(f => f.target).id,
    child: 0,
    studyId: 8
  };
  const updated = await act(s, "recruit", selection);
  expect(updated.workspace.done.recruit).toBeTruthy();
  await expect(act(s, "recruit", selection)).rejects.toMatchObject({ status: 409 });
  await expect(act(updated, "recruit", selection)).rejects.toMatchObject({ status: 400 });
  await expect(act(updated, "recruit", { ...selection, familyId: 2 })).rejects.toMatchObject({ status: 400 });
  expect(account.connection).not.toHaveBeenCalled();
});

test("full loop uses only registered resources, no attendees, and only the verified inbox", async () => {
  let s = await start("full");
  expect(s.workspace.resources).toBeUndefined();
  s = await act(s, "offer", { visitId: 1, slots: s.workspace.slots });
  expect(s.workspace.warning).toBe(true);
  expect(account.deliver).not.toHaveBeenCalled();
  const slots = [later(8), later(9), later(10)];
  s = await act(s, "offer", { visitId: 1, slots, to: "someone@example.org", calendarId: "primary" });
  expect(account.deliver).toHaveBeenCalledWith(
    { email, auth },
    recipient,
    expect.any(String),
    expect.stringContaining("docs.google.com")
  );
  forms.listResponses.mockResolvedValue([
    { answers: { q1: { textAnswers: { answers: [{ value: labels[1] }] } } } }
  ]);
  await workspace.sweep();
  s = (await workspace.status(user)).session;
  expect(s.workspace.response).toBe(slots[1]);
  expect(forms.closeForm).toHaveBeenCalledWith(auth, "practice-form");
  await expect(act(s, "confirm", { visitId: 1, staffId: 4, time: slots[0] })).rejects.toMatchObject({
    status: 400
  });
  s = await act(s, "confirm", { visitId: 1, staffId: 4, time: slots[1] });
  s = await act(s, "send", { visitId: 1 });
  await expect(act(s, "send", { visitId: 1 })).rejects.toMatchObject({ status: 409 });
  s = await act(s, "move", { reason: "Parent request", visitId: 2, staffId: 4, time: later(11) });
  s = await act(s, "cancel", { visitId: 3, reason: "Changed plans" });
  expect(Object.keys(s.workspace.done)).toEqual(["offer", "confirm", "move", "cancel"]);
  await act(s, "end");
  await workspace.sweep();
  expect(forms.trashForm).toHaveBeenCalledWith(auth, "practice-form");
  for (const [request] of auth.request.mock.calls) {
    expect(request.url).not.toContain("primary");
    expect(request.data?.attendees).toBeUndefined();
    if (request.method && request.url.includes("/events")) expect(request.params.sendUpdates).toBe("none");
  }
  expect(rows[0].progress).toEqual({});
  expect(rows[0].simulatedEmail).toBeNull();
});
test("cleanup keeps resource IDs on failure and the scheduler retries", async () => {
  const s = await start("full");
  auth.request.mockRejectedValueOnce(new Error("revoked"));
  expect(await act(s, "end")).toBeNull();
  expect(rows[0]).toMatchObject({ status: "closed", FK_Personnel: null, simulatedEmail: null });
  const next = await start();
  await workspace.sweep();
  expect(rows[0].progress.cleanup.resources.calendar).toBe("training-calendar");
  expect(rows[0].progress.workspace).toBeUndefined();
  expect(rows[0].lastError).toBeTruthy();
  expect((await workspace.status(user)).session.id).toBe(next.id);
  await workspace.sweep();
  expect(rows[0].googleAccountId).toBeNull();
  expect(rows[0].progress).toEqual({});
  expect(db.trainingResult.create).toHaveBeenCalledTimes(1);
});
test("inactivity expires sessions without extending them via status", async () => {
  await start();
  rows[0].expiresAt = new Date(0);
  expect((await workspace.status(user)).session.workspace).toBeNull();
  await workspace.sweep();
  expect(rows[0].status).toBe("closed");
});

test("start replay cannot produce a second workspace or restart a closed session", async () => {
  const input = { operationId: randomUUID(), level: "basic" };
  const result = await workspace.start(user, input);
  expect(await workspace.start(user, input)).toEqual(result);
  await act(result.session, "end");
  await expect(workspace.start(user, input)).rejects.toMatchObject({ status: 409 });
  expect(rows).toHaveLength(1);
});

test("retryable calendar failure keeps form and calendar identifiers until verified cleanup", async () => {
  let s = await start("full");
  s = await act(s, "offer", { visitId: 1, slots: s.workspace.slots });
  s = await act(s, "offer", { visitId: 1, slots: [later(8), later(9), later(10)] });
  forms.trashForm.mockRejectedValueOnce(new Error("Drive unavailable"));
  const next = await act(s, "reset", { operationId: randomUUID() });
  expect(next.level).toBe("basic");
  expect(forms.trashForm).not.toHaveBeenCalled();
  await workspace.sweep();
  expect(rows[0].progress.cleanup.resources.forms).toEqual(["practice-form"]);
  expect(rows[0].progress.cleanup.resources.calendar).toBe("training-calendar");
  await workspace.sweep();
  expect(forms.trashForm).toHaveBeenCalledTimes(2);
  expect(rows[0].status).toBe("closed");
});

test("Gmail plus aliases only derive from the verified session and the booked family", async () => {
  account.consume.mockReturnValueOnce({
    simulatedEmail: "learner@gmail.com",
    googleAccountId: email,
    emailVerifiedAt: new Date()
  });
  const s = await start("full");
  const family = s.workspace.visits[1].familyId;
  await act(s, "send", { visitId: 2, to: "ignored@example.org", familyId: 555 });
  expect(account.deliver.mock.calls[0][1]).toBe("learner+drdb-s" + s.id + "-f" + family + "@gmail.com");
});

test("the appointment scenario are available without an inbox, including an in-app family response", async () => {
  let s = (await workspace.start(user, { operationId: randomUUID() })).session;
  s = await act(s, "offer", { visitId: 1, slots: s.workspace.slots });
  const slots = [later(8), later(9), later(10)];
  s = await act(s, "offer", { visitId: 1, slots });
  expect(s.workspace.response).toBe(slots[1]);
  await expect(act(s, "confirm", { visitId: 1, staffId: 4, time: slots[0] })).rejects.toMatchObject({
    status: 400
  });
  s = await act(s, "confirm", { visitId: 1, staffId: 4, time: slots[1] });
  expect(s.workspace.done.confirm).toBeTruthy();
  await act(s, "end");
  const { attempt } = require("../api/services/training/progress");
  expect(attempt(db.trainingResult.create.mock.calls[0][0])).toMatchObject({ count: 1, total: 10 });
  expect(account.connection).not.toHaveBeenCalled();
  expect(account.deliver).not.toHaveBeenCalled();
});
test("optional delivery keeps previous work in the same session", async () => {
  let s = await start();
  s = await act(s, "note", { familyId: 1, note: "Practice" });
  s = await act(s, "offer", { visitId: 1, slots: s.workspace.slots });
  const next = await act(s, "offer", {
    visitId: 1,
    slots: [later(8), later(9), later(10)],
    proof: "verified"
  });
  expect(next.id).toBe(s.id);
  expect(next.workspace.done.history).toBe(s.workspace.done.history);
  expect(next.workspace.awaiting).toBe(true);
  expect(next.level).toBe("full");
  expect(account.consume).toHaveBeenCalledWith(user, "verified", s.id);
});

test("ten scenarios validate outcomes, allow private retries and archive earned credit", async () => {
  let s = await start();
  const run = async (action, input) => {
    s = await act(s, action, input);
  };
  const reject = async (action, input) =>
    expect(act(s, action, input)).rejects.toMatchObject({ status: 400 });
  const family = {
    name: "Taylor",
    search: "Taylor",
    childName: "Max",
    dob: "2022-02-03",
    language: "English",
    secondName: "Sam",
    secondDob: "2023-04-03",
    secondLanguage: "French",
    note: "Contact by email",
    preference: "Email"
  };
  await reject("family", { ...family, search: "Someone else" });
  await reject("family", { ...family, name: "Practice Rowan", search: "Practice Rowan" });
  await run("family", family);
  await run("recruit", {
    familyId: s.workspace.families.find(f => f.target).id,
    child: 0,
    studyId: 8,
    note: "Called"
  });
  await run("offer", { visitId: 1, slots: s.workspace.slots });
  await run("offer", { visitId: 1, slots: [later(8), later(9), later(10)] });
  await run("confirm", { visitId: 1, staffId: 4, time: s.workspace.response });
  await run("move", { visitId: 2, staffId: 4, time: later(11), reason: "Work" });
  const details = { date: later(30).slice(0, 10), note: "Parent called", draft: "Thanks for coming" };
  await reject("outcome", { ...details, scenario: "decline", status: "Do not contact" });
  await reject("outcome", { ...details, scenario: "defer", status: "Follow up later", date: "2020-01-01" });
  for (const [scenario, status] of Object.entries({
    decline: "Rejected",
    defer: "Follow up later",
    withdraw: "Do not contact",
    complete: "Completed",
    missed: "No Show"
  })) {
    await run("outcome", { scenario, status, ...details });
  }
  const record = id => s.workspace.families.find(f => f.id === s.workspace.visits[id - 1].familyId);
  expect(record(9).blocked).toBe(false);
  expect(record(5).blocked).toBe(true);
  expect(record(10).children[0].eligibility[8]).toMatch(/paused/);
  expect(record(4).children[0].history).toContain(8);
  const assignments = [8, -1].map((studyId, i) => ({
    studyId,
    staffId: 4,
    time: require("moment-timezone")
      .tz("America/Toronto")
      .add(20, "days")
      .startOf("day")
      .hour(9 + i)
      .toISOString()
  }));
  await reject("siblings", { assignments: [assignments[0], assignments[0]], draft: "Both visits" });
  await run("siblings", { assignments, draft: "Mia at 9, Leo at 10" });
  expect(new Set(s.workspace.visits.map(v => v.id)).size).toBe(s.workspace.visits.length);
  for (const [scenario] of s.workspace.lessons) await run("retry", { scenario });
  expect(s.workspace.done).toEqual({});
  expect(s.workspace.visits).toHaveLength(13);
  await act(s, "end");
  const result = db.trainingResult.create.mock.calls[0][0];
  expect(require("../api/services/training/progress").attempt(result)).toMatchObject({
    count: 10,
    total: 10,
    completedAt: expect.any(String)
  });
  expect(JSON.stringify(result)).not.toContain("Parent called");
});

test("ordinary screens earn credit from incremental private saves", async () => {
  let s = await start();
  const save = async (op, familyId, fields = {}) => {
    s = await act(s, "record", { op, familyId, ...fields });
  };
  const id = v => s.workspace.visits.find(row => row.id === v).familyId;
  const date = later(35).slice(0, 10);
  const note = "Spoke to parent";
  await save("register", null, {
    name: "Test parent",
    search: "Test parent",
    language: "French",
    email: "practice@example.org"
  });
  const family = s.workspace.registeredId;
  await save("child", family, { name: "First child", dob: "2022-04-04" });
  await save("child", family, { name: "Second child", dob: "2023-04-04" });
  expect(s.workspace.done.family).toBeUndefined();
  await save("details", family, { note });
  await save("attended", id(4));
  await save("details", id(4), { date });
  expect(s.workspace.done.complete).toBeUndefined();
  await save("conversation", id(4), { note: "Thank you for visiting" });
  await save("missed", id(13), { note });
  await save("details", id(13), { date });
  await save("defer", id(10), { note, date });
  await save("decline", id(9), { note });
  await save("details", id(5), { blocked: true, reason: "No more contact" });
  const siblings = s.workspace.siblingId;
  const first = require("moment-timezone")
    .tz("America/Toronto")
    .add(15, "days")
    .startOf("day")
    .hour(9);
  await save("sibling", siblings, { child: 0, studyId: 8, time: first.toISOString(), staffId: 4 });
  expect(s.workspace.done.siblings).toBeUndefined();
  await save("details", siblings, { date });
  await save("sibling", siblings, {
    child: 1,
    studyId: -1,
    time: first.add(1, "hour").toISOString(),
    staffId: 4
  });
  await save("details", siblings, { note: "Both bookings confirmed" });
  expect(Object.keys(s.workspace.done).sort()).toEqual([
    "complete",
    "decline",
    "defer",
    "family",
    "missed",
    "siblings",
    "withdraw"
  ]);
  expect(account.connection).not.toHaveBeenCalled();
});

test("practice inbox is private, survives pause, and requires the requested schedule change", async () => {
  let s = await start();
  const b = await start("basic", other);
  const row = () => s.workspace.inbox.find(t => t.id === 2);
  const mail = (op, more = {}) => act(s, "mail", { op, visitId: 2, lastReplyAt: row().lastReplyAt, ...more });
  expect(s.workspace.inbox).toHaveLength(5);
  expect(row().status).toBe("new");
  s = await mail("claim");
  await expect(mail("resolved", { outcome: "appointment-updated" })).rejects.toMatchObject({ status: 400 });
  await expect(mail("reply", { message: "Hello", afterSend: "answered" })).rejects.toMatchObject({
    status: 400
  });
  s = await mail("reply", { message: "Private practice response", afterSend: "in-progress" });
  s = await act(s, "pause");
  s = await act(s, "resume");
  expect(row().messages.at(-1).text).toBe("Private practice response");
  expect((await workspace.status(other)).session).toEqual(b);
  expect(s.workspace.done).toEqual({});
  s = await act(s, "move", { visitId: 2, staffId: 4, reason: "Work conflict", time: later(9) });
  expect(row().updatedAt).toBe(s.workspace.done.move);
  s = await mail("resolved", { outcome: "appointment-updated" });
  expect(row().status).toBe("resolved");
  await expect(mail("claim")).rejects.toMatchObject({ status: 409 });
  s = await act(s, "retry", { scenario: "move" });
  expect(row().status).toBe("new");
  expect(row().messages).toHaveLength(1);
  expect(row().updatedAt).toBeUndefined();
  await act(s, "end");
  expect(JSON.stringify(db.trainingResult.create.mock.calls[0][0])).not.toContain("Private practice");
  expect(account.connection).not.toHaveBeenCalled();
  expect(account.deliver).not.toHaveBeenCalled();
});

test("offering times generates a fresh parent message and stale replies cannot claim it", async () => {
  let s = await start();
  const original = s.workspace.inbox.find(t => t.id === 1);
  s = await act(s, "mail", { op: "claim", visitId: 1, lastReplyAt: original.lastReplyAt });
  const slots = [later(30), later(31), later(32)];
  s = await act(s, "offer", { visitId: 1, slots });
  const latest = s.workspace.inbox.find(t => t.id === 1);
  expect(latest.status).toBe("new");
  expect(latest.messages.at(-1).text).toContain("Please confirm");
  expect(latest.selection).toEqual(slots[1]);
  await expect(
    act(s, "mail", { op: "claim", visitId: 1, lastReplyAt: original.lastReplyAt })
  ).rejects.toMatchObject({ status: 409 });
  s = await act(s, "confirm", { visitId: 1, staffId: 4, time: slots[1] });
  s = await act(s, "mail", {
    op: "reply",
    visitId: 1,
    lastReplyAt: latest.lastReplyAt,
    message: "Booked",
    afterSend: "answered"
  });
  expect(s.workspace.inbox.find(t => t.id === 1).status).toBe("resolved");
  expect(account.deliver).not.toHaveBeenCalled();
});

test.each(["legacy", "previous lab"])("an obsolete %s session exposes only an exit", async kind => {
  const s = await start();
  if (kind === "legacy") rows[0].scenarioVersion = 1;
  else rows[0].FK_Lab = 999;
  expect((await workspace.status(user)).session).toEqual({ id: s.id, status: "obsolete", workspace: null });
  await expect(act(s, "reset", { operationId: randomUUID() })).rejects.toMatchObject({ status: 409 });
  expect(await act(s, "end")).toBeNull();
  expect((await start()).id).not.toBe(s.id);
});

test("simultaneous trainees in one lab can claim the same simulated email independently", async () => {
  const [a, b] = await Promise.all([start(), start("basic", other)]);
  expect(a.workspace.inbox).toHaveLength(5);
  const claim = (person, session) =>
    workspace.mutate(person, session.id, {
      action: "mail",
      revision: session.workspace.revision,
      visitId: 1,
      op: "claim",
      lastReplyAt: session.workspace.inbox[0].lastReplyAt
    });
  await expect(claim(user, b)).rejects.toMatchObject({ status: 409 });
  await Promise.all([claim(user, a), claim(other, b)]);
  await act(a, "end");
  expect((await workspace.status(other)).session.workspace.inbox[0].status).not.toBe("new");
  expect(account.connection).not.toHaveBeenCalled();
});

test("cleanup recovers interrupted creation by exact name and skips primary calendars", async () => {
  await start("full");
  rows[0].progress.workspace.resources = {
    pendingCalendar: "unique",
    pendingFolder: "folder's",
    pendingForm: "form",
    forms: []
  };
  await workspace.mutate(user, 1, { action: "end" });
  auth.request.mockClear();
  auth.request
    .mockResolvedValueOnce({
      data: {
        items: [
          { summary: "unique", id: "primary", primary: true, accessRole: "owner" },
          { summary: "unique", id: "owned@group.calendar.google.com", accessRole: "owner" }
        ]
      }
    })
    .mockResolvedValueOnce({ data: { files: [{ id: "folder-id" }] } })
    .mockResolvedValueOnce({ data: { files: [{ id: "form-id" }] } });
  await workspace.sweep();
  expect(forms.trashForm).toHaveBeenCalledWith(auth, "form-id");
  expect(auth.request.mock.calls[1][0].params.q).toContain("folder\\'s");
  expect(auth.request.mock.calls.at(-1)[0].url).toContain("owned%40group.calendar.google.com");
  expect(rows[0].progress).toEqual({});
});

test("ambiguous cleanup remains queued and visible to the owning lab", async () => {
  const s = await start("full");
  rows[0].progress.workspace.resources = { pendingFolder: "duplicate", forms: [] };
  await act(s, "end");
  auth.request.mockResolvedValueOnce({ data: { files: [{ id: "one" }, { id: "two" }] } });
  await workspace.sweep();
  const [job] = await require("../api/services/training/cleanup").list(1);
  expect(job.error).toMatch(/review matching/);
  expect(job.attempts).toBe(1);
  expect(rows[0].googleAccountId).toBe(email);
});

test("failed, interrupted, and legacy attempts release their owners during maintenance", async () => {
  await start();
  await start("basic", other);
  rows[0].status = "failed";
  rows[1].scenarioVersion = 1;
  await workspace.sweep();
  expect(rows.every(row => row.FK_Personnel === null)).toBe(true);
  await start();
  rows[2].status = "tearing_down";
  rows[2].updatedAt = new Date(0);
  rows[2].progress.lease = "stale";
  rows[2].progress.until = 0;
  await workspace.sweep();
  expect(rows[2].status).toBe("closed");
});

test("a running action blocks early close but an expired lease can be recovered", async () => {
  const s = await start();
  rows[0].progress.lease = "pending";
  rows[0].progress.until = Date.now() + 60000;
  await expect(act(s, "end")).rejects.toMatchObject({ status: 409 });
  rows[0].progress.until = 0;
  expect(await act(s, "end")).toBeNull();
});

test("status can supply an older attempt's inbox without changing stored progress", async () => {
  const s = await start();
  delete rows[0].progress.workspace.inbox;
  const snapshot = (await workspace.status(user)).session.workspace;
  expect(snapshot.inbox).toHaveLength(5);
  expect(rows[0].progress.workspace.inbox).toBeUndefined();
  await act(s, "mail", { op: "claim", visitId: 1, lastReplyAt: snapshot.inbox[0].lastReplyAt });
  expect(rows[0].progress.workspace.inbox[0].claimed).toBe(true);
});

test("a failed setup releases working access immediately without a sweep or training credit", async () => {
  db.study.findAll.mockRejectedValueOnce(new Error("catalog failed"));
  await expect(start()).rejects.toMatchObject({ status: 502 });
  expect(rows[0]).toMatchObject({ status: "closed", FK_Personnel: null, progress: {} });
  await expect(require("../api/services/trainingService").resolveAccess(user.id)).resolves.toBeUndefined();
  expect(db.trainingResult.create).not.toHaveBeenCalled();
  expect((await start()).status).toBe("active");
});

test("failed Google setup queues partial resources and releases the owner before Google recovers", async () => {
  auth.request.mockRejectedValueOnce(new Error("calendar interrupted"));
  await expect(start("full")).rejects.toMatchObject({ status: 502 });
  expect(rows[0]).toMatchObject({
    status: "closed",
    FK_Personnel: null,
    simulatedEmail: null,
    googleAccountId: email
  });
  expect(rows[0].progress.cleanup.resources.pendingCalendar).toMatch(/^DRDB Training /);
  expect(rows[0].progress.workspace).toBeUndefined();
  expect((await workspace.status(user)).session).toBeNull();
  expect(db.trainingResult.create).not.toHaveBeenCalled();
});

test.each(["failed", "provisioning", "tearing_down"])(
  "the owner can end an idle %s attempt immediately",
  async status => {
    const s = await start();
    rows[0].status = status;
    expect(await act(s, "end")).toBeNull();
    expect(rows[0].FK_Personnel).toBeNull();
  }
);

test("non-Gmail mailboxes keep their verified address and get a family-specific subject", async () => {
  const s = await start("full");
  await act(s, "send", { visitId: 2 });
  expect(account.deliver).toHaveBeenCalledWith(
    { email, auth },
    recipient,
    expect.stringContaining("[S" + s.id + " F" + s.workspace.visits[1].familyId + "]"),
    expect.any(String)
  );
});
