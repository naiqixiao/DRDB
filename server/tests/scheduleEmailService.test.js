// In-memory stand-ins for the conversation tables, so the service's rules run for real.
jest.mock("../api/models/DRDB", () => {
  const threads = [];
  const messages = [];
  let id = 0;
  const row = (values) => ({
    ...values,
    update: async function (changes) { Object.assign(this, changes); return this; },
  });
  const unique = (error) => Object.assign(new (require("sequelize").UniqueConstraintError)({ message: error }), {});
  return {
    __threads: threads, __messages: messages,
    personnel: { findOne: jest.fn() },
    schedule: { findOne: jest.fn() },
    appointment: { findAll: jest.fn() },
    study: {},
    sequelize: { transaction: async (work) => work({ LOCK: { UPDATE: "UPDATE" } }) },
    scheduleEmailThread: {
      findOne: jest.fn(async ({ where }) => threads.find((thread) => where.currentKey !== undefined && thread.currentKey === where.currentKey) || null),
      max: jest.fn(async (_field, { where }) => Math.max(0, ...threads.filter((thread) => thread.FK_Schedule === where.FK_Schedule).map((thread) => thread.sequence)) || null),
      create: jest.fn(async (values) => {
        if (values.currentKey && threads.some((thread) => thread.currentKey === values.currentKey)) throw unique("current");
        const created = row({ id: ++id, ...values });
        threads.push(created);
        return created;
      }),
      findAll: jest.fn(),
    },
    scheduleEmailMessage: { create: jest.fn(async (values) => { const created = { id: ++id, ...values }; messages.push(created); return created; }) },
  };
});

const model = require("../api/models/DRDB");
const service = require("../api/services/scheduleEmailService");

const appointment = (overrides = {}) => ({ id: 1, FK_Schedule: 10, FK_Family: 4, Study: { FK_Lab: 7 }, ...overrides });
const schedule = (overrides = {}) => ({ id: 10, FK_Family: 4, Status: "TBD", BookingGeneration: 0, ...overrides });

beforeEach(() => {
  model.__threads.length = 0;
  model.__messages.length = 0;
  jest.clearAllMocks();
  model.schedule.findOne.mockResolvedValue(schedule());
  model.appointment.findAll.mockResolvedValue([appointment(), appointment({ id: 2 })]);
  model.personnel.findOne.mockResolvedValue({ id: 1, FK_Lab: 7, Role: "RA", Retired: 0 });
});

const context = (emailType, scheduleOverrides) => ({
  labId: 7, emailType, schedule: schedule(scheduleOverrides), purpose: service.resolvePurpose(emailType, schedule(scheduleOverrides)),
  appointmentIds: [1, 2],
});
const send = (ctx, extra = {}) => service.recordOutbound({
  context: ctx, account: "lab@example.org", to: "Parent <parent@example.org>", subject: "Hello",
  result: { id: `m${model.__messages.length + 1}`, threadId: `t${model.__messages.length + 1}` }, ...extra,
});

describe("loadContext", () => {
  const base = { labId: 7, scheduleId: 10, emailType: "Introduction" };

  test("derives the appointment selection from the schedule when omitted", async () => {
    await expect(service.loadContext(base)).resolves.toMatchObject({ appointmentIds: [1, 2], purpose: "recruitment" });
  });

  test("keeps a valid selection", async () => {
    await expect(service.loadContext({ ...base, appointmentIds: [2] })).resolves.toMatchObject({ appointmentIds: [2] });
  });

  test.each([
    ["a missing schedule id", { scheduleId: undefined }, 400, "SCHEDULE_REQUIRED"],
    ["a non-numeric schedule id", { scheduleId: "10; DROP" }, 400, "SCHEDULE_REQUIRED"],
    ["a missing email type", { emailType: undefined }, 400, "EMAIL_TYPE_REQUIRED"],
    ["an empty selection", { appointmentIds: [] }, 400, "APPOINTMENTS_REQUIRED"],
    ["an appointment from another schedule", { appointmentIds: [1, 99] }, 400, "APPOINTMENT_MISMATCH"],
    ["an unknown email type", { emailType: "Newsletter" }, 400, "UNKNOWN_EMAIL_PURPOSE"],
  ])("rejects %s", async (_name, change, status, code) => {
    await expect(service.loadContext({ ...base, ...change })).rejects.toMatchObject({ status, code });
  });

  test("rejects a schedule that no longer exists", async () => {
    model.schedule.findOne.mockResolvedValue(null);
    await expect(service.loadContext(base)).rejects.toMatchObject({ status: 404 });
  });

  test("rejects a schedule with no appointments", async () => {
    model.appointment.findAll.mockResolvedValue([]);
    await expect(service.loadContext(base)).rejects.toMatchObject({ code: "SCHEDULE_EMPTY" });
  });

  test("rejects another lab's schedule before rendering", async () => {
    model.appointment.findAll.mockResolvedValue([appointment({ Study: { FK_Lab: 9 } })]);
    await expect(service.loadContext(base)).rejects.toMatchObject({ status: 403 });
  });

  test("rejects appointments from a different family", async () => {
    model.appointment.findAll.mockResolvedValue([appointment(), appointment({ id: 2, FK_Family: 5 })]);
    await expect(service.loadContext(base)).rejects.toMatchObject({ code: "FAMILY_MISMATCH" });
  });
});

describe("authorizeRequester", () => {
  test("allows the requester's own lab and Admins", async () => {
    await expect(service.authorizeRequester({ id: 1 }, 7)).resolves.toBeTruthy();
    model.personnel.findOne.mockResolvedValue({ id: 1, FK_Lab: 2, Role: "Admin" });
    await expect(service.authorizeRequester({ id: 1 }, 7)).resolves.toBeTruthy();
  });

  test.each([
    ["another lab", { id: 1, FK_Lab: 2, Role: "RA" }],
    ["a retired account", { id: 1, FK_Lab: 7, Role: "RA", Retired: 1 }],
    ["an unknown account", null],
  ])("refuses %s", async (_name, requester) => {
    model.personnel.findOne.mockResolvedValue(requester);
    await expect(service.authorizeRequester({ id: 1 }, 7)).rejects.toMatchObject({ status: 403 });
  });
});

describe("resolvePurpose", () => {
  test.each([
    ["Introduction", "TBD", "recruitment"], ["Follow-up", "TBD", "recruitment"],
    ["TimeOffer", "TBD", "recruitment"], ["TimeOffer", "Rescheduling", "rescheduling"], ["TimeOffer", "No Show", "rescheduling"],
    ["Reschedule", "Rescheduling", "rescheduling"], ["noShowReminder", "No Show", "rescheduling"], ["cancelledReminder", "Cancelled", "rescheduling"],
    ["Confirmation", "Confirmed", "appointment"], ["ScheduleUpdate", "Confirmed", "appointment"], ["Reminder", "Confirmed", "appointment"],
    ["ThankYou", "Confirmed", "completion"],
  ])("%s on a %s schedule is %s", (type, status, purpose) => {
    expect(service.resolvePurpose(type, { Status: status })).toBe(purpose);
  });
});

describe("recordOutbound", () => {
  test("later messages of the same purpose and booking join one conversation", async () => {
    model.schedule.findOne.mockResolvedValue(schedule({ Status: "Confirmed", BookingGeneration: 1 }));
    const ctx = context("Confirmation", { Status: "Confirmed", BookingGeneration: 1 });
    await send(ctx);
    await send({ ...ctx, emailType: "Reminder" });
    expect(model.__threads).toHaveLength(1);
    expect(model.__messages.map((message) => [message.threadRowId, message.emailType])).toEqual([[1, "Confirmation"], [1, "Reminder"]]);
    expect(model.__messages.every((message) => message.FK_Schedule === 10)).toBe(true);
  });

  test("the full cycle produces five conversations under one schedule", async () => {
    // Each step: [email type, status, booking generation when the email is sent].
    const steps = [
      ["Introduction", "TBD", 0], ["TimeOffer", "TBD", 0],
      ["Confirmation", "Confirmed", 1], ["Reminder", "Confirmed", 1],
      ["Reschedule", "Rescheduling", 2], ["TimeOffer", "Rescheduling", 2],
      ["Confirmation", "Confirmed", 3], ["Reminder", "Confirmed", 3],
      ["ThankYou", "Confirmed", 3],
    ];
    for (const [type, status, generation] of steps) {
      model.schedule.findOne.mockResolvedValue(schedule({ Status: status, BookingGeneration: generation }));
      await send(context(type, { Status: status, BookingGeneration: generation }));
    }
    expect(model.__threads.map((thread) => thread.purpose)).toEqual(["recruitment", "appointment", "rescheduling", "appointment", "completion"]);
    expect(model.__threads.map((thread) => thread.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(model.__threads.map((thread) => thread.FK_Schedule))).toEqual(new Set([10]));
    expect(model.__messages).toHaveLength(9);
  });

  test("a changed mailbox or recipient set starts a fresh conversation and never revives the old one", async () => {
    const ctx = context("Introduction");
    await send(ctx);
    await send(ctx, { account: "other@example.org" });
    await send(ctx);
    expect(model.__threads).toHaveLength(3);
    expect(model.__threads.filter((thread) => thread.currentKey)).toHaveLength(1);
    expect(model.__threads[2].sequence).toBe(3);
    await send(ctx, { to: "second@example.org" });
    expect(model.__threads).toHaveLength(4);
  });

  test("two schedules of one family with the same subject never share a conversation", async () => {
    const a = context("Introduction");
    const b = { ...context("Introduction"), schedule: { id: 11, BookingGeneration: 0 } };
    model.schedule.findOne.mockImplementation(async ({ where }) => schedule({ id: where.id }));
    await send(a);
    await send(b);
    expect(model.__threads).toHaveLength(2);
    expect(model.__threads.map((thread) => thread.FK_Schedule).sort()).toEqual([10, 11]);
  });

  test("records the Gmail thread of the first message only", async () => {
    const ctx = context("Introduction");
    await send(ctx);
    await send(ctx);
    expect(model.__threads[0]).toMatchObject({ gmailThreadId: "t1", rootMessageId: "m1", account: "lab@example.org" });
  });

  test("a bookkeeping failure after delivery is swallowed", async () => {
    model.scheduleEmailMessage.create.mockRejectedValueOnce(new Error("database offline"));
    jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(send(context("Introduction"))).resolves.toBeNull();
  });
});

describe("normalizeRecipients", () => {
  test("ignores case, display names, order and duplicates", () => {
    expect(service.normalizeRecipients("Parent <B@Example.org>", "a@example.org, b@example.org")).toBe("a@example.org,b@example.org");
  });
});

describe("timeline", () => {
  test("refuses another lab's schedule", async () => {
    model.appointment.findAll.mockResolvedValue([appointment({ Study: { FK_Lab: 9 } })]);
    await expect(service.timeline({ labId: 7, scheduleId: 10, userData: { id: 1 } })).rejects.toMatchObject({ status: 403 });
    expect(model.scheduleEmailThread.findAll).not.toHaveBeenCalled();
  });

  test("lists conversations in order with a chronological message list", async () => {
    model.scheduleEmailThread.findAll.mockResolvedValue([
      { id: 1, purpose: "recruitment", sequence: 1, subject: "Invitation", bookingGeneration: 0, currentKey: null,
        Messages: [{ id: 1, emailType: "Introduction", direction: "out", state: "sent", sentAt: new Date("2026-03-01") }] },
      { id: 2, purpose: "appointment", sequence: 2, subject: "Visit", bookingGeneration: 1, currentKey: "10:7:1:appointment",
        Messages: [{ id: 2, emailType: "Confirmation", direction: "out", state: "sent", sentAt: new Date("2026-03-03") },
          { id: 3, emailType: "Reminder", direction: "out", state: "sent", sentAt: new Date("2026-03-10") }] },
    ]);
    const result = await service.timeline({ labId: 7, scheduleId: 10, userData: { id: 1 } });
    expect(result.conversations.map((conversation) => conversation.purpose)).toEqual(["recruitment", "appointment"]);
    expect(result.messages.map((message) => message.type)).toEqual(["Introduction", "Confirmation", "Reminder"]);
    expect(result.conversations[1].current).toBe(true);
  });
});

test.each(["Rescheduling", "No Show", "Cancelled", "Rescheduled"])("Follow-up continues %s outreach", Status => {
  expect(service.resolvePurpose("Follow-up", { Status })).toBe("rescheduling");
});

test("delivery records the validated booking, even when a different booking is now current", async () => {
  model.schedule.findOne.mockResolvedValue(schedule({ BookingGeneration: 3 }));
  await send(context("Reminder", { Status: "Confirmed", BookingGeneration: 1 }));
  expect(model.__threads[0].bookingGeneration).toBe(1);
});

test("one logical conversation keeps each actual subject and Gmail thread in both history views", async () => {
  await send(context("Introduction"), { subject: "Invitation" });
  await send(context("Follow-up"), { subject: "A question" });
  expect(model.__threads).toHaveLength(1);
  model.scheduleEmailThread.findAll.mockResolvedValue([{ ...model.__threads[0], Messages: model.__messages }]);
  const history = await service.timeline({ scheduleId: 10, labId: 7, userData: { id: 1 } });
  expect(history.conversations[0].subject).toBe("Invitation");
  for (const messages of [history.messages, history.conversations[0].messages]) {
    expect(messages).toMatchObject([
      { subject: "Invitation", gmailThreadId: "t1" },
      { subject: "A question", gmailThreadId: "t2" },
    ]);
  }
});

test("an interactive composer cannot silently expand an omitted selection to the full schedule", async () => {
  await expect(service.loadContext({
    labId: 7, scheduleId: 10, emailType: "Introduction", requireSelection: true,
  })).rejects.toMatchObject({ code: "APPOINTMENTS_REQUIRED" });
});
