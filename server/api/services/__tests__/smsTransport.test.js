jest.mock("../../models/DRDB", () => ({}));
const client = require("../sms/twilioClient");
const { signatureFor } = require("../../routes/smsWebhook");
const { keywordOf } = require("../sms/ingest");
const config = require("../sms/config");

const saved = { ...process.env };
const sid = `SM${"a".repeat(32)}`;
const answer = (status, data) => ({ ok: status < 400, status, json: async () => data });
const message = { from: "+14165550100", to: "+14165550123", body: "Hi", messagingServiceSid: "MG1", statusCallback: "https://x.example.org/s" };
beforeEach(() => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: "AC1", TWILIO_API_KEY: "SK1", TWILIO_API_SECRET: "secret", DB_NAME: "DRDB" });
  global.fetch = jest.fn();
});
afterEach(() => { process.env = { ...saved }; });

test("a send carries the expected fields and an expiry", async () => {
  fetch.mockResolvedValue(answer(201, { sid, status: "queued", direction: "outbound-api", num_media: "0" }));
  await expect(client.sendMessage(message)).resolves.toMatchObject({ sid, status: "queued", direction: "outbound" });
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json");
  expect(Object.fromEntries(new URLSearchParams(options.body))).toEqual({
    To: message.to, From: message.from, Body: "Hi", MessagingServiceSid: "MG1", StatusCallback: message.statusCallback, ValidityPeriod: "14400",
  });
});

test.each([
  ["a refusal", () => fetch.mockResolvedValue(answer(400, { code: 21610, message: "+14165550123 opted out" })), true],
  ["a server error", () => fetch.mockResolvedValue(answer(503, {})), false],
  ["a request timeout", () => fetch.mockResolvedValue(answer(408, {})), false],
  ["no answer", () => fetch.mockRejectedValue(new Error("timeout")), false],
  ["a dropped connection", () => fetch.mockRejectedValue(Object.assign(new Error("x"), { cause: { code: "ECONNRESET" } })), false],
  ["no connection", () => fetch.mockRejectedValue(Object.assign(new Error("x"), { cause: { code: "ECONNREFUSED" } })), true],
])("%s is %s certain not to have been sent", async (_, arrange, definitive) => {
  arrange();
  const error = await client.sendMessage(message).catch(e => e);
  expect(Boolean(error.definitive)).toBe(definitive);
  expect(JSON.stringify({ ...error, message: error.message })).not.toContain("4165550123");
});

test("no demo reaches the real service, even with credentials", async () => {
  for (const name of ["DRDB_DEMO", "DRDB_DEMO_GOOGLE", "drdb_demo_x"]) {
    process.env.DB_NAME = name;
    await expect(client.sendMessage(message)).rejects.toMatchObject({ code: "SMS_DISABLED" });
  }
  expect(fetch).not.toHaveBeenCalled();
});

test("listing follows every page and never returns part of the list", async () => {
  fetch.mockResolvedValueOnce(answer(200, { messages: [{ sid: "1", direction: "inbound" }], next_page_uri: "/2010-04-01/next" }))
    .mockResolvedValueOnce(answer(200, { messages: [{ sid: "2", direction: "inbound" }] }));
  expect((await client.listMessages({ to: message.from })).map(row => row.sid)).toEqual(["1", "2"]);
  fetch.mockResolvedValueOnce(answer(200, { messages: [], next_page_uri: "/2010-04-01/next" })).mockResolvedValueOnce(answer(500, {}));
  await expect(client.listMessages({})).rejects.toThrow();
});

test("the signature matches the example in Twilio's own library", () => {
  // twilio-node, spec/validation.spec.js
  expect(signatureFor("12345", "https://mycompany.com/myapp.php?foo=1&bar=2", {
    CallSid: "CA1234567890ABCDE", Caller: "+14158675309", Digits: "1234", From: "+14158675309", To: "+18005551212",
  })).toBe("RSOYDt4T1cUTdK1PDd93/VVr8B8=");
});

test("only a text that is just a keyword is a keyword", () => {
  for (const text of ["STOP", " stop. ", "STOP?", "\"Stop\"", "Arrêt", "unsubscribe"]) expect(keywordOf(text)).toBe("STOP");
  for (const text of ["Please stop by at 2", "yes", "", "Don't cancel"]) expect(keywordOf(text)).toBeNull();
  expect(keywordOf("yes", "START")).toBe("START");
});

test("real texts reach only test numbers until families are approved", () => {
  Object.assign(process.env, { SMS_TEST_NUMBERS: "416-555-0190, bad", SMS_FAMILIES_APPROVED: "" });
  expect(config.recipientAllowed("+14165550190")).toBe(true);
  expect(config.recipientAllowed("+14165550123")).toBe(false);
  process.env.SMS_FAMILIES_APPROVED = "true";
  expect(config.recipientAllowed("+14165550123")).toBe(true);
});

test("family webhook setup requires an HTTPS base URL and signing credentials", () => {
  Object.assign(process.env, { SMS_PUBLIC_URL: "https://lab.example.org", TWILIO_AUTH_TOKEN: "" });
  expect(config.webhookReady()).toBe(false);
  process.env.TWILIO_AUTH_TOKEN = "test";
  expect(config.webhookReady()).toBe(true);
  for (const url of ["http://lab.example.org", "https://lab.example.org/?id=1", "https://lab.example.org/#fragment"]) {
    process.env.SMS_PUBLIC_URL = url;
    expect(config.webhookReady()).toBe(false);
  }
});
