const express = require("express");
const request = require("supertest");
jest.mock("../api/middleware/check-auth", () => (req, res, next) => { req.userData = { id: 1 }; next(); });
jest.mock("../api/services/reengagementService", () => ({ getRequester: async () => ({ id: 1, FK_Lab: 2 }) }));
jest.mock("../api/services/scheduleService", () => ({}));
jest.mock("../api/services/aiReplyGuidance", () => ({ replyText: () => null }));
jest.mock("../api/models/DRDB", () => ({
  sequelize: { transaction: async fn => fn({ LOCK: { UPDATE: "UPDATE" } }) },
  scheduleTimeOffer: { findOne: jest.fn() },
  familyEmailReply: { findOne: jest.fn() },
  familyEmailSend: { create: jest.fn(), findOne: jest.fn() },
  familyEmailEvent: { create: jest.fn() },
  lab: { findByPk: async () => ({ id: 2, LabName: "Study Lab" }) },
  schedule: { findAll: async () => [{ id: 15, Status: "TBD", Family: { id: 3 }, Appointments: [{ id: 7, Study: { FK_Lab: 2 } }] }] },
}));
jest.mock("../api/services/emailBrandingService", () => ({
  prepareEmail: async ({ htmlBody }) => ({ htmlBody, inlineImages: [] }),
}));
jest.mock("googleapis", () => ({ google: { gmail: jest.fn(), auth: {} } }));
jest.mock("../api/utils/emailUtil", () => ({
  ...jest.requireActual("../api/utils/emailUtil"), getLabOAuth2Client: () => ({}),
}));

const { google } = require("googleapis");
const model = require("../api/models/DRDB");
const app = express();
app.use(express.json());
app.use("/replies", require("../api/routes/familyEmailReplies"));
const original = process.env.FAMILY_EMAIL_TRACKING_LABS;
afterAll(() => {
  if (original === undefined) delete process.env.FAMILY_EMAIL_TRACKING_LABS;
  else process.env.FAMILY_EMAIL_TRACKING_LABS = original;
});
const gmailSend = jest.fn();
let root, latest, headers, tracked;
const compose = { replyId: 11, scheduleId: 15, recipient: "parent@example.org", text: "Thanks!\n<Hello>", afterSend: "waiting" };
const post = (changes = {}) => request(app).post("/replies/10/reply").send({ ...compose, ...changes });
beforeEach(() => {
  jest.resetAllMocks();
  process.env.FAMILY_EMAIL_TRACKING_LABS = "2";
  root = { id: 10, account: "lab@example.org", threadId: "thread", scheduleId: 15, labId: 2,
    assigneeId: 1, kind: "parent", status: "in-progress", update: jest.fn() };
  latest = { ...root, id: 11, messageId: "gmail-id" };
  tracked = { id: 40, update: jest.fn() };
  headers = { From: '"Parent, Pat" <parent@example.org>', Subject: "Study visit",
    "Message-ID": "<parent@example.org>", References: "<lab@example.org>" };
  model.familyEmailReply.findOne.mockImplementation(async ({ where }) => where.id ? root : latest);
  model.familyEmailSend.create.mockResolvedValue(tracked);
  google.gmail.mockReturnValue({ users: {
    getProfile: async () => ({ data: { emailAddress: root.account } }),
    messages: {
      send: gmailSend,
      get: async () => ({ data: { id: "gmail-id", threadId: "thread", payload: {
        headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      } } }),
    },
  } });
  gmailSend.mockResolvedValue({ data: { id: "out", threadId: "thread" } });
});

test("sends a threaded, tracked reply to the verified address and marks waiting", async () => {
  const result = await post({ to: "wrong@example.org", threadId: "wrong", subject: "wrong" }).expect(200);
  expect(result.body).toEqual({ sent: true, updated: true });
  const [{ requestBody }, options] = gmailSend.mock.calls[0];
  expect(options.retry).toBe(false);
  expect(requestBody.threadId).toBe("thread");
  const mime = Buffer.from(requestBody.raw, "base64url").toString();
  expect(mime).toContain("To: parent@example.org\r\n");
  expect(mime).toContain("In-Reply-To: <parent@example.org>\r\n");
  expect(mime).toContain("References: <lab@example.org>\r\n <parent@example.org>");
  expect(mime).toContain(Buffer.from("Re: Study visit").toString("base64"));
  expect(mime).toContain(Buffer.from("Thanks!<br>&lt;Hello&gt;").toString("base64"));
  expect(model.familyEmailSend.create).toHaveBeenCalledWith(expect.objectContaining({
    actorId: 1, familyId: 3, scheduleId: 15, recipient: compose.recipient,
  }), expect.anything());
  expect(root.update).toHaveBeenCalledWith({ status: "waiting" }, expect.anything());
});

test("shows the Reply-To address before sending and rejects a different recipient", async () => {
  headers["Reply-To"] = "new@example.org";
  const { body } = await request(app).get("/replies/10/preview").expect(200);
  expect(body.compose).toMatchObject({ recipient: "new@example.org", differentRecipient: true });
  await post().expect(409);
  expect(gmailSend).not.toHaveBeenCalled();
});

test.each([{ status: "resolved" }, { assigneeId: 8 }, { kind: "bounce" }, { kind: "automatic" }])(
  "rejects an ineligible reply %j", async changes => {
    Object.assign(root, changes);
    await post().expect(409);
    expect(gmailSend).not.toHaveBeenCalled();
  });

test("blocks stale, malformed and duplicate sends", async () => {
  await post({ replyId: 10 }).expect(409);
  await post({ text: " " }).expect(400);
  model.familyEmailSend.findOne.mockResolvedValue({ state: "pending" });
  await post().expect(409);
  headers["Reply-To"] = "one@example.org, two@example.org";
  await post().expect(409);
  expect(gmailSend).not.toHaveBeenCalled();
});

test("can resolve an answered email", async () => {
  await post({ afterSend: "answered" }).expect(200);
  expect(root.update).toHaveBeenCalledWith({ status: "resolved", outcome: "answered" }, expect.anything());
});

test("uncertain sends leave the conversation and tracking reservation intact", async () => {
  gmailSend.mockRejectedValue(new Error("timeout"));
  const { body } = await post().expect(502);
  expect(body.message).toContain("Sent mail");
  expect(root.update).not.toHaveBeenCalled();
  expect(tracked.update).not.toHaveBeenCalled();
});

test("a new incoming email during send prevents auto-resolution without prompting a resend", async () => {
  gmailSend.mockImplementation(async () => {
    latest = { ...latest, id: 12 };
    return { data: { id: "out", threadId: "thread" } };
  });
  const { body } = await post({ afterSend: "answered" }).expect(200);
  expect(body).toEqual({ sent: true, updated: false });
  expect(root.update).not.toHaveBeenCalled();
});

describe("time offer reply template", () => {
  const offer = {
    id: 42, prefillEntry: "entry.1", timeZone: "America/Toronto",
    expiresAt: new Date(Date.now() + 3600000), Slots: [{ startAt: new Date(Date.now() + 7200000) }],
    links: [
      { label: "Tuesday & Thursday", url: "https://docs.google.com/forms/d/real?entry.1=slot" },
      { label: "None", url: "https://docs.google.com/forms/d/real?entry.1=none" },
    ],
  };
  test.each([true, false])("sends one threaded message with saved form links (prefilled %s)", async prefilled => {
    model.scheduleTimeOffer.findOne.mockResolvedValue({ ...offer, prefillEntry: prefilled ? "entry.1" : null });
    const { body } = await request(app).get("/replies/10/preview").expect(200);
    expect(body.compose.canOffer).toBe(true);
    await post({ timeOfferId: 42, text: prefilled ? "My message" : "", replyHtml: "injected" }).expect(200);
    expect(gmailSend).toHaveBeenCalledTimes(1);
    const { requestBody } = gmailSend.mock.calls[0][0];
    expect(requestBody.threadId).toBe("thread");
    const mime = Buffer.from(requestBody.raw, "base64url").toString();
    const html = Buffer.from(mime.split("Content-Type: text/html")[1].split("\r\n\r\n")[1].split("\r\n--")[0], "base64").toString();
    expect(html).not.toContain("injected");
    if (prefilled) expect(html.startsWith("My message")).toBe(true);
    expect(html).toContain("Tuesday &amp; Thursday");
    expect(html).toContain("https://docs.google.com/forms/d/real?entry.1=none");
    expect(html.includes("entry.1=slot")).toBe(prefilled);
    expect(html.indexOf("Submit")).toBeLessThan(html.indexOf("<ul>"));
    expect(model.scheduleTimeOffer.findOne).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 42, labId: 2, FK_Schedule: 15, ActiveScheduleId: 15,
        status: "active", formState: "open" }), lock: true,
    }));
    expect(model.familyEmailSend.create.mock.calls[0][0].operationKey).toMatch(/^offer:42:reply:2:11:/);
  });
  test("rejects stale, replaced, or elapsed offers before sending", async () => {
    model.scheduleTimeOffer.findOne.mockResolvedValueOnce(offer).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...offer, Slots: [{ startAt: new Date(0) }] });
    await post({ timeOfferId: 42 }).expect(409);
    await post({ timeOfferId: 42 }).expect(409);
    await post({ timeOfferId: 42, afterSend: "answered" }).expect(409);
    expect(gmailSend).not.toHaveBeenCalled();
    expect(model.familyEmailSend.create).not.toHaveBeenCalled();
  });
});
