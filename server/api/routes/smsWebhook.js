const { createHmac, timingSafeEqual } = require("crypto");
const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const { senderFor } = require("../services/sms/senders");
const { publicUrl } = require("../services/sms/config");
const { ingestInbound } = require("../services/sms/ingest");
const { recordStatus } = require("../services/sms/delivery");

// Called by Twilio, not by a signed-in user. The signature is the only proof of origin.

/** https://www.twilio.com/docs/usage/security#validating-requests */
function signatureFor(token, url, params) {
  const data = Object.keys(params).sort().reduce((text, key) => text + key + params[key], url);
  return createHmac("sha1", token).update(data, "utf8").digest("base64");
}

function verify(req, res, next) {
  const { TWILIO_AUTH_TOKEN: token, TWILIO_ACCOUNT_SID: account } = process.env;
  const base = publicUrl();
  const params = req.body || {};
  const given = Buffer.from(String(req.get("X-Twilio-Signature") || ""));
  if (!token || !account || !base || Object.values(params).some(value => typeof value !== "string")) return res.sendStatus(403);
  const expected = Buffer.from(signatureFor(token, base + req.originalUrl, params));
  if (given.length !== expected.length || !timingSafeEqual(given, expected) || params.AccountSid !== account) return res.sendStatus(403);
  next();
}

// Answer only after the event is saved. An error makes Twilio report a failure, and the poller recovers it.
router.post("/inbound", verify, asyncHandler(async (req, res) => {
  const { MessageSid, From, To, Body, OptOutType, NumMedia } = req.body;
  await ingestInbound({ sid: MessageSid, from: From, to: To, body: Body, optOutType: OptOutType, numMedia: NumMedia });
  // Twilio already answers STOP and START itself.
  res.type("text/xml").send("<Response/>");
}));

router.post("/status/:reference", verify, asyncHandler(async (req, res) => {
  const { MessageSid, MessageStatus, ErrorCode, From } = req.body;
  const sender = await senderFor(From);
  if (sender && /^[0-9a-f]{32}$/.test(req.params.reference)) {
    await recordStatus({ reference: req.params.reference, sid: MessageSid, status: MessageStatus, errorCode: ErrorCode, sender });
  }
  res.sendStatus(204);
}));

module.exports = router;
module.exports.signatureFor = signatureFor;
