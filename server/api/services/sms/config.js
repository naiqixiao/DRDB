const { normalizeCanadianPhone } = require("./phone");
const client = require("./twilioClient");

const limit = (value, fallback) => /^\d{1,6}$/.test(value || "") ? Number(value) : fallback;
const testNumbers = () => (process.env.SMS_TEST_NUMBERS || "").split(",").map(value => normalizeCanadianPhone(value)).filter(Boolean);

/** Until SMS_FAMILIES_APPROVED is set, real texts go only to the internal test numbers. */
const recipientAllowed = phone => client.usingFake() || process.env.SMS_FAMILIES_APPROVED === "true" || testNumbers().includes(phone);

/** The address Twilio calls. It must be the exact public address, or signatures will not match. */
const publicUrl = () => {
  try {
    const url = new URL(process.env.SMS_PUBLIC_URL || "");
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash ? url.href.replace(/\/+$/, "") : null;
  } catch { return null; }
};

module.exports = {
  testNumbers, recipientAllowed, publicUrl,
  webhookReady: () => Boolean(publicUrl() && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
  familySending: () => process.env.SMS_FAMILIES_APPROVED === "true" && !client.usingFake(),
  dailyMessages: () => limit(process.env.SMS_DAILY_MESSAGES, 200),
  dailySegments: () => limit(process.env.SMS_DAILY_SEGMENTS, 500),
  statusCallback: reference => publicUrl() ? `${publicUrl()}/api/sms/webhook/status/${reference}` : undefined,
};
