jest.mock("../api/services/aiProvider", () => ({ callProvider: jest.fn() }));
jest.mock("../api/services/timezoneService", () => ({
  getEffectiveTimezone: jest.fn().mockResolvedValue("America/Toronto"),
}));
const { callProvider } = require("../api/services/aiProvider");
const { summarizeReply, replyProvider } = require("../api/services/aiReplyGuidance");

const originalEnv = process.env;
const booking = { Status: "Confirmed", AppointmentTime: "2027-01-11T15:00:00Z" };
const email = {
  subject: "Private subject", from: "private@example.org",
  text: "Could we move to Friday afternoon? Call 123-456-7890 or write to me@example.org.\nOn Monday someone wrote:\nPlease cancel.",
};
beforeEach(() => {
  process.env = { ...originalEnv, AI_EMAIL_ENABLED: "true", AI_EMAIL_ALLOW_REAL_DATA: "true", AI_EMAIL_PROVIDER: "local" };
  callProvider.mockReset().mockResolvedValue({ intent: "move", summary: "Requests Friday afternoon.", requestedTime: "Friday afternoon" });
});
afterEach(() => { process.env = originalEnv; });

test.each(["AI_EMAIL_ENABLED", "AI_EMAIL_ALLOW_REAL_DATA"])("requires %s before transmitting a reply", async key => {
  process.env[key] = "false";
  expect(await summarizeReply(1, email, booking)).toBeNull();
  expect(callProvider).not.toHaveBeenCalled();
});

test("does not summarize partial or empty message bodies", async () => {
  for (const input of [{ ...email, snippetOnly: true }, { text: "  " }, { text: "> Old reply" }]) {
    expect(await summarizeReply(1, input, booking)).toBeNull();
  }
  expect(callProvider).not.toHaveBeenCalled();
});

test("uses lab time, filters quoted history and gives the actual scheduling actions", async () => {
  const result = await summarizeReply(1, email, booking);
  expect(result.currentVisit).toContain("10:00 AM EST");
  expect(result.requestedTime).toBe("Friday afternoon");
  expect(result.nextStep).toContain("Update appointment time");
  expect(result.nextStep).toContain("Reschedule (need to follow-up)");
  const input = callProvider.mock.calls[0][0][1].content;
  expect(input).not.toMatch(/Private subject|example.org|123-456|Please cancel/);
  expect(input).toContain("Friday afternoon");
});

test.each([
  ["confirm", "leave the appointment unchanged"],
  ["cancel", "verify the family"],
  ["question", "answer the family"],
  ["waiting", "waiting for parent"],
  ["unknown", "clarify"],
])("uses reviewed next steps for %s and rejects invented times", async (intent, expected) => {
  callProvider.mockResolvedValue({ summary: "Family replied.", intent, requestedTime: "Monday at 6 pm", nextStep: "Delete booking" });
  const result = await summarizeReply(1, email, booking);
  expect(result.requestedTime).toBe("");
  expect(result.nextStep.toLowerCase()).toContain(expected);
});

test("completed visits are flagged for review", async () => {
  expect((await summarizeReply(1, email, { ...booking, Completed: 1 })).nextStep).toContain("before editing");
});

test("requires credentials for a cloud provider", () => {
  process.env.AI_EMAIL_PROVIDER = "groq";
  delete process.env.GROQ_API_KEY;
  expect(replyProvider()).toBeNull();
});

test("a resolved request gets a summary without repeating the scheduling action", async () => {
  const result = await summarizeReply(1, email, booking, { kind: "parent", resolved: true });
  expect(result.summary).toBe("Requests Friday afternoon.");
  expect(result.nextStep).toContain("already resolved");
  expect(result.nextStep).not.toContain("Update appointment time");
});

test.each([["bounce", "Verify the address"], ["automatic", "automatic response"]])(
  "%s notices do not turn quoted requests into appointment changes", async (kind, expected) => {
    const result = await summarizeReply(1, email, booking, { kind });
    expect(result.requestedTime).toBe("");
    expect(result.nextStep).toContain(expected);
  }
);

test("unmatched replies can be summarized without inventing a booking", async () => {
  const result = await summarizeReply(1, email, null);
  expect(result.status).toBeNull();
  expect(result.currentVisit).toBeNull();
  expect(result.nextStep).toContain("Match this reply");
});
