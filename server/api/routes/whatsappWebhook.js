const { Router } = require("express");
const { createHmac, timingSafeEqual } = require("crypto");
const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");
const { whatsappSenderFor } = require("../services/sms/senders");
const { ingestWhatsAppInbound } = require("../services/sms/ingest");
const { recordStatus } = require("../services/sms/delivery");

// Public, like smsWebhook.js: Meta has no login. app.js keeps this path raw
// (express.raw, 5mb) before its JSON parser runs; the signature is checked
// over req.body, the exact request bytes, before anything is parsed. This
// router stays mounted only behind app.js's maintenance and webhook gates.

const router = Router();
const { maskPhone: mask } = require("../services/sms/phone");

function sameSecret(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function signatureFor(rawBody, secret) {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

function signatureOk(rawBody, header, secret) {
  if (!secret || !Buffer.isBuffer(rawBody) || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice("sha256=".length), "utf8");
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"), "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

router.get("/", (req, res) => {
  if (req.query["hub.mode"] !== "subscribe" || !sameSecret(req.query["hub.verify_token"], process.env.WHATSAPP_VERIFY_TOKEN)) {
    return res.status(403).send("Forbidden");
  }
  res.type("text/plain").send(String(req.query["hub.challenge"] ?? ""));
});

const STATUS_STATE = { sent: "sent", delivered: "delivered", read: "delivered", failed: "failed" };

function messageBody(message) {
  switch (message.type) {
    case "text": return message.text?.body;
    case "button": return message.button?.text;
    case "interactive": return message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title;
    default: {
      const part = message[message.type];
      return `[Attachment not downloaded]${part?.caption ? ` ${part.caption}` : ""}`;
    }
  }
}

const stamp = value => {
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 253402300799 ? new Date(seconds * 1000) : null;
};

async function processMessage(message, sender, phoneNumberId) {
  if (!message || typeof message !== "object" || !message.id || typeof message.type !== "string") {
    console.warn("[WhatsApp] Ignored a malformed webhook message.");
    return;
  }
  // A present `from` that is not 8 to 15 digits will never match a number;
  // skip it as malformed instead of failing the batch for ever.
  if (message.from != null && message.from !== "" && !/^\d{8,15}$/.test(String(message.from))) {
    console.warn("[WhatsApp] Ignored a webhook message with a malformed sender number.");
    return;
  }
  if (message.type === "reaction") return; // Reactions are neither saved nor errors.
  const body = messageBody(message);
  if (body == null || body === "") {
    console.warn(`[WhatsApp] Ignored a ${message.type} webhook message for ${mask(sender.phoneNumber)}.`);
    return;
  }
  const result = await ingestWhatsAppInbound({
    id: message.id, from: message.from, fromUserId: message.from_user_id ?? null,
    body, sender, phoneNumberId, at: stamp(message.timestamp),
  });
  return result === "saved";
}

async function processStatus(item, sender) {
  if (!item || typeof item !== "object" || !item.id || !STATUS_STATE[item.status]) return;
  return recordStatus({
    reference: item.biz_opaque_callback_data, sid: item.id, status: STATUS_STATE[item.status],
    errorCode: item.status === "failed" ? item.errors?.[0]?.code : undefined,
    at: stamp(item.timestamp) ?? new Date(), sender, channel: "whatsapp",
  });
}

router.post("/", asyncHandler(async (req, res) => {
  if (!signatureOk(req.body, req.get("X-Hub-Signature-256"), process.env.WHATSAPP_APP_SECRET)) {
    return res.status(403).json({ message: "Bad signature." });
  }
  let payload;
  try {
    payload = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(500).json({ message: "Could not read the webhook." });
  }
  let failed = false;
  const proven = new Map();
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (change?.field !== "messages" || !phoneNumberId) {
        console.warn("[WhatsApp] Ignored a webhook change with no sender.");
        continue;
      }
      const sender = await whatsappSenderFor(phoneNumberId);
      if (!sender) {
        console.warn("[WhatsApp] Ignored a webhook for an unknown sender.");
        continue;
      }
      let saved = false;
      // Catch per item: one bad message must not keep a later STOP or
      // status in the same change from ever being saved.
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        try {
          if (await processMessage(message, sender, String(phoneNumberId))) saved = true;
        } catch {
          failed = true;
          console.warn(`[WhatsApp] Could not save a webhook message for ${mask(sender.phoneNumber)}.`);
        }
      }
      for (const item of Array.isArray(value.statuses) ? value.statuses : []) {
        try {
          if (await processStatus(item, sender)) saved = true;
        } catch {
          failed = true;
          console.warn(`[WhatsApp] Could not save a webhook status for ${mask(sender.phoneNumber)}.`);
        }
      }
      // Only a fully saved batch proves the webhook reached this sender.
      if (saved && String(sender.phoneNumberId) === String(phoneNumberId)) proven.set(sender.id, sender);
    }
  }
  for (const [id, sender] of proven) {
    if (failed) break;
    try {
      await model.whatsappSender.update({ lastWebhookAt: new Date() }, { where: { id, phoneNumberId: sender.phoneNumberId, wabaId: sender.wabaId } });
    } catch {
      failed = true;
    }
  }
  if (failed) return res.status(500).json({ message: "Some webhook items could not be saved." });
  res.sendStatus(200);
}));

router.signatureFor = signatureFor;
router.signatureOk = signatureOk;
router.messageBody = messageBody;
module.exports = router;
