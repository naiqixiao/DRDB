const express = require("express");
const request = require("supertest");
const { Op } = require("sequelize");
jest.mock("../api/middleware/check-auth", () => (req, res, next) => { req.userData = { id: 1 }; next(); });
jest.mock("../api/services/reengagementService", () => ({ getRequester: jest.fn() }));
jest.mock("../api/services/scheduleService", () => ({}));
jest.mock("../api/services/familyEmailTracking", () => ({ enabled: () => true, uncertainSince: () => new Date() }));
jest.mock("../api/models/DRDB", () => ({
  family: { update: jest.fn() }, familyEmailEvent: { create: jest.fn() },
  sequelize: { transaction: fn => fn({ LOCK: { UPDATE: "UPDATE" } }) },
  familyEmailReply: { update: jest.fn(), findOne: jest.fn(), findAll: jest.fn(), count: jest.fn() },
  scheduleTimeOfferSlot: { findAll: jest.fn() },
  scheduleTimeOffer: { findAll: jest.fn() },
  familyEmailMailbox: { findAll: jest.fn() }, familyEmailSend: { findAll: jest.fn() },
  personnel: { findAll: jest.fn() }, schedule: { findAll: jest.fn() },
}));
jest.mock("../api/services/familyReplyPreview", () => ({
  replySenders: jest.fn(),
  previewReply: jest.fn(async (_, reply) => ({ text: reply.messageId })),
}));
jest.mock("../api/services/aiReplyGuidance", () => ({
  replyProvider: () => "local", replyText: preview => preview.text,
  summarizeReply: jest.fn(async () => ({ summary: "Reply summary" })),
}));
const { getRequester } = require("../api/services/reengagementService");
const model = require("../api/models/DRDB");
const { previewReply, replySenders } = require("../api/services/familyReplyPreview");
const { summarizeReply } = require("../api/services/aiReplyGuidance");
const app = express();
app.use(express.json());
app.use("/replies", require("../api/routes/familyEmailReplies"));
const root = { id: 10, labId: 2, kind: "parent", threadId: "t", account: "lab@example.org", status: "resolved", scheduleId: 15 };
const latest = { ...root, id: 11, status: "linked", parentId: 10, messageId: "last before resolution" };

beforeEach(() => {
  jest.resetAllMocks();
  model.scheduleTimeOffer.findAll.mockResolvedValue([]);
  getRequester.mockResolvedValue({ id: 1, FK_Lab: 2, Role: "RA" });
  previewReply.mockImplementation(async (_, reply) => ({ text: reply.messageId }));
  summarizeReply.mockResolvedValue({ summary: "Reply summary" });
  model.schedule.findAll.mockResolvedValue([{ id: 15, Appointments: [{ Study: { FK_Lab: 2 } }] }]);
});

test("resolved preview and guidance use the same group and exclude later follow-ups", async () => {
  const find = model.familyEmailReply.findOne;
  find.mockResolvedValueOnce(root).mockResolvedValueOnce(latest).mockResolvedValueOnce(root).mockResolvedValueOnce(latest);
  const response = await request(app).get("/replies/10/preview").expect(200);
  expect(response.body).toMatchObject({ text: latest.messageId, aiProvider: "local", replyId: 11 });
  expect(find.mock.calls[0][0].where).toEqual({ id: 10, labId: 2, status: { [Op.ne]: "linked" } });
  expect(find.mock.calls[1][0].where[Op.or]).toEqual([{ id: 10 }, { parentId: 10, status: "linked" }]);
  await request(app).post("/replies/10/guidance").send({ replyId: 11, scheduleId: 15 }).expect(200);
  expect(summarizeReply).toHaveBeenCalledWith(2, { text: latest.messageId }, expect.objectContaining({ id: 15 }), { kind: "parent", resolved: true });
});

test("an unmatched automatic reply has its own preview", async () => {
  const item = { ...root, scheduleId: null, status: "new", kind: "automatic", messageId: "auto" };
  model.familyEmailReply.findOne.mockResolvedValue(item);
  const response = await request(app).get("/replies/10/preview").expect(200);
  expect(response.body.text).toBe("auto");
  expect(model.familyEmailReply.findOne.mock.calls[1][0].where.kind).toBe("automatic");
});

test("a hidden booking cannot be treated as an unmatched reply", async () => {
  model.familyEmailReply.findOne.mockResolvedValue(root);
  model.schedule.findAll.mockResolvedValue([]);
  await request(app).get("/replies/10/preview").expect(404);
  expect(previewReply).not.toHaveBeenCalled();
});

test.each([
  [{ code: "REPLY_MAILBOX_MISMATCH" }, "different Gmail account"],
  [{ response: { status: 404 } }, "specific message"],
])("distinguishes mailbox errors from a stale queue entry", async (error, reason) => {
  model.familyEmailReply.findOne.mockResolvedValueOnce(root).mockResolvedValueOnce(latest);
  previewReply.mockRejectedValueOnce(error);
  const response = await request(app).get("/replies/10/preview").expect(404);
  expect(response.body.message).toContain(reason);
});

test.each(["open", "other", "resolved"])("%s shows contacts only for visible family bookings", async view => {
  model.familyEmailReply.findAll.mockResolvedValueOnce([
    { ...root, receivedAt: new Date(1000) }, { ...root, id: 12, scheduleId: 16 }, { ...root, id: 13, scheduleId: null },
  ]).mockResolvedValueOnce([{ ...latest, receivedAt: new Date(2000) }]).mockResolvedValue([]);
  replySenders.mockResolvedValue(new Map([[11, "caregiver@example.org"], [13, "unknown@example.org"]]));
  model.familyEmailMailbox.findAll.mockResolvedValue([]);
  model.familyEmailSend.findAll.mockResolvedValue([]);
  model.personnel.findAll.mockResolvedValue([]);
  const Family = { id: 1, NamePrimary: "Test", Email: "family@example.org", Phone: "5551234567", CellPhone: "5551230000" };
  model.schedule.findAll.mockResolvedValue([
    { id: 15, Family, Appointments: [{ Study: { FK_Lab: 2 } }] },
    { id: 16, Family, Appointments: [{ Study: { FK_Lab: 2 } }, { Study: { FK_Lab: 3 } }] },
  ]);
  const { body } = await request(app).get("/replies").query({ view, includeSenders: true }).expect(200);
  expect(replySenders.mock.calls[0][1].map(row => row.id)).toEqual([11, 13]);
  expect(body.items[1]).not.toHaveProperty("senderEmail");
  expect(body.items[2].senderEmail).toBe("unknown@example.org");
  expect(body.items[0]).toMatchObject({ familyId: 1, savedEmail: Family.Email, senderEmail: "caregiver@example.org", phone: Family.Phone, cellPhone: Family.CellPhone });
  for (const item of body.items.slice(1)) {
    for (const key of ["savedEmail", "familyId", "phone", "cellPhone"]) expect(item).not.toHaveProperty(key);
  }
});

describe("update a matched family's email", () => {
  const change = { familyId: 3, scheduleId: 15, savedEmail: "old@example.org", senderEmail: "new@example.org" };
  const save = (values = {}) => request(app).patch("/replies/10/family-email").send({ ...change, ...values });
  beforeEach(() => {
    model.familyEmailReply.findOne.mockResolvedValueOnce(root).mockResolvedValueOnce(latest)
      .mockResolvedValueOnce(root).mockResolvedValueOnce(latest);
    model.schedule.findAll.mockResolvedValue([{ id: 15, Family: { id: 3, Email: change.savedEmail }, Appointments: [{ Study: { FK_Lab: 2 } }] }]);
    model.family.update.mockResolvedValue([1]);
    replySenders.mockResolvedValue(new Map([[latest.id, change.senderEmail]]));
  });
  test("only the verified sender is saved and the change is recorded", async () => {
    await save().expect(204);
    expect(replySenders).toHaveBeenCalledWith(2, [latest], { refresh: true });
    expect(model.family.update).toHaveBeenCalledWith({ Email: change.senderEmail },
      expect.objectContaining({ where: { id: 3, Email: change.savedEmail, TrainingSet: false } }));
    expect(model.familyEmailEvent.create).toHaveBeenCalledWith(
      { replyId: 10, action: "family-email-updated", targetId: 3, actorId: 1 }, expect.anything());
  });
  test.each([
    { familyId: 4 }, { scheduleId: 40 }, { savedEmail: "stale@example.org" }, { senderEmail: "other@example.org" },
  ])("rejects stale or mismatched data %j", async values => {
    await save(values).expect(409);
    expect(model.family.update).not.toHaveBeenCalled();
  });
  test("rejects a different sender that arrived during confirmation", async () => {
    model.familyEmailReply.findOne.mockReset().mockResolvedValueOnce(root).mockResolvedValueOnce(latest)
      .mockResolvedValueOnce(root).mockResolvedValueOnce({ ...latest, id: 14 });
    await save().expect(409);
    expect(model.family.update).not.toHaveBeenCalled();
  });
  test("does not allow an automatic reply to change the family email", async () => {
    model.familyEmailReply.findOne.mockReset().mockResolvedValue({ ...root, kind: "automatic" });
    await save().expect(409);
    expect(model.family.update).not.toHaveBeenCalled();
  });
  test("respects real-Google demo recipient restrictions", async () => {
    const old = process.env.DEMO_GOOGLE;
    process.env.DEMO_GOOGLE = "real";
    try {
      await save().expect(403);
      expect(model.family.update).not.toHaveBeenCalled();
    } finally {
      if (old === undefined) delete process.env.DEMO_GOOGLE;
      else process.env.DEMO_GOOGLE = old;
    }
  });
});

test("the booking table shows the owner of the latest open reply even when viewing resolved items", async () => {
  const row = { ...root, status: "in-progress", receivedAt: new Date(2000), assigneeId: 8 };
  model.familyEmailReply.findAll.mockResolvedValueOnce([]).mockResolvedValueOnce([
    row, { ...row, id: 6, receivedAt: new Date(1000), assigneeId: 3 },
  ]);
  model.familyEmailMailbox.findAll.mockResolvedValue([]);
  model.familyEmailSend.findAll.mockResolvedValue([]);
  model.personnel.findAll.mockResolvedValue([{ id: 8, Name: "Chris" }]);
  model.schedule.findAll.mockResolvedValue([{ id: 15, Family: { NamePrimary: "Test" }, Appointments: [{ Study: { FK_Lab: 2 } }] }]);
  const { body } = await request(app).get("/replies?view=resolved").expect(200);
  expect(body.bookings).toEqual([expect.objectContaining({ id: 10, assigneeId: 8, assignee: "Chris" })]);
  expect(model.personnel.findAll.mock.calls[0][0].where).toEqual({ id: [8], FK_Lab: 2 });
});

test.each(["Admin", "PI", "Lab manager", "RA"])("%s can claim an open row, only managers can assign", async Role => {
  getRequester.mockImplementation(async id => ({ id, FK_Lab: 2, Role }));
  model.familyEmailReply.findOne.mockResolvedValue({ ...root, status: "new", assigneeId: null });
  model.familyEmailReply.update.mockResolvedValue([1]);
  await request(app).patch("/replies/10").send({ action: "claim", previousAssigneeId: null }).expect(204);
  expect(model.familyEmailReply.update.mock.calls[0][0]).toEqual({ status: "in-progress", assigneeId: 1 });
  await request(app).patch("/replies/10").send({ action: "assign", assigneeId: 4, previousAssigneeId: null })
    .expect(Role === "RA" ? 409 : 204);
  expect(model.familyEmailReply.update).toHaveBeenCalledTimes(Role === "RA" ? 1 : 2);
});

test("a stale table assignment cannot overwrite a colleague's claim", async () => {
  getRequester.mockResolvedValue({ id: 1, FK_Lab: 2, Role: "PI" });
  model.familyEmailReply.findOne.mockResolvedValue({ ...root, status: "in-progress", assigneeId: 8 });
  await request(app).patch("/replies/10").send({ action: "assign", assigneeId: 4, previousAssigneeId: null }).expect(409);
  expect(model.familyEmailReply.update).not.toHaveBeenCalled();
});

describe("time offers in the open queue", () => {
  const send = { id: 20, scheduleId: 15, actorId: 1, operationKey: "offer:7:abc", createdAt: new Date(3000) };
  const offer = { id: 7, ActiveScheduleId: 15, status: "active" };
  const row = { ...root, status: "in-progress", receivedAt: new Date(1000), assigneeId: 1 };
  async function queue({ current = offer, offers = [current], sends = [send], replies = [], items = [row] } = {}) {
    model.scheduleTimeOffer.findAll.mockResolvedValue(offers);
    model.familyEmailSend.findAll.mockResolvedValueOnce([]).mockResolvedValue(sends);
    model.familyEmailReply.findAll.mockResolvedValueOnce(items).mockResolvedValueOnce(items).mockResolvedValue(replies);
    model.familyEmailMailbox.findAll.mockResolvedValue([]);
    model.personnel.findAll.mockResolvedValue([]);
    model.schedule.findAll.mockResolvedValue(offers.map(entry => ({
      id: entry.ActiveScheduleId, Family: { NamePrimary: "Test" }, Appointments: [{ Study: { FK_Lab: 2 } }],
    })));
    return (await request(app).get("/replies").expect(200)).body;
  }
  test("shows selected and suggested times newest response first, even after a separate email", async () => {
    const offers = [
      offer,
      { id: 8, ActiveScheduleId: 16, status: "responded", respondedAt: new Date(5000), selectedSlotId: 51 },
      { id: 9, ActiveScheduleId: 17, status: "responded", respondedAt: new Date(6000), preferredText: "Tuesday 2–4 PM" },
      { id: 10, ActiveScheduleId: 18, status: "responded", respondedAt: new Date(4000) },
    ];
    const sends = offers.map(entry => ({
      ...send, scheduleId: entry.ActiveScheduleId, operationKey: `offer:${entry.id}:abc`,
    }));
    const label = "Monday, December 21, 2026 at 3:00 PM (EST)";
    model.scheduleTimeOfferSlot.findAll.mockResolvedValue([{ id: 51, offerId: 8, label }]);
    const replies = [{ scheduleId: 16, kind: "parent", receivedAt: new Date(7000) }];
    const data = await queue({ offers, sends, replies, items: [] });
    expect(data.timeOffers).toMatchObject([
      { scheduleId: 17, preferredText: "Tuesday 2–4 PM" },
      { scheduleId: 16, selected: true, chosenTime: label },
      { scheduleId: 18, selected: false, preferredText: null },
      { scheduleId: 15, responded: false },
    ]);
    expect(model.scheduleTimeOfferSlot.findAll).toHaveBeenCalledTimes(1);
  });
  test("confirmed resends create one wait without inventing an incoming message", async () => {
    const data = await queue({ sends: [send, { ...send, id: 19 }], items: [] });
    expect(data.items).toEqual([]);
    expect(data.timeOffers).toMatchObject([{ scheduleId: 15, responded: false }]);
    expect(model.familyEmailSend.findAll).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ labId: 2, state: "sent" }),
    }));
  });
  test.each([["active", "waiting"], ["responded", "new"]])("a %s offer updates the sender's claimed reply", async (status, expected) => {
    const data = await queue({ current: { ...offer, status } });
    expect(data.items[0].status).toBe(expected);
    expect(data.bookings[0].status).toBe(expected);
  });
  test.each(["parent", "bounce"])("%s mail ends the automatic wait", async kind => {
    const data = await queue({ replies: [{ kind, sendId: 20, scheduleId: 15, receivedAt: new Date(4000) }] });
    expect(data.timeOffers).toEqual([]);
  });
  test("a replacement draft does not inherit an earlier send", async () => {
    expect((await queue({ current: { ...offer, id: 8 } })).timeOffers).toEqual([]);
  });
});
