const { where: sqlWhere, fn, col, Op } = require("sequelize");
const { createHash } = require("crypto");
const model = require("../../models/DRDB");
const { normalizeCanadianPhone, maskPhone } = require("./phone");
const { inTransaction, applyKeyword, blockNumber } = require("./suppression");
const { senderFor } = require("./senders");

// Incoming texts from the webhook and the poller. Both may bring the same text,
// in any order. The opt-out is saved first, whether or not a family is found.

const STOP = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT", "ARRET", "ARRÊT"];
const START = ["START", "UNSTOP"];

/** Twilio's own reading wins. Otherwise only a text that is exactly a keyword counts. */
function keywordOf(body, optOutType) {
  const given = String(optOutType || "").toUpperCase();
  if (["STOP", "START", "HELP"].includes(given)) return given;
  const word = String(body || "").toUpperCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  return STOP.includes(word) ? "STOP" : START.includes(word) ? "START" : null;
}

const lastTen = field => fn("RIGHT", fn("REGEXP_REPLACE", col(field), "[^0-9]", ""), 10);

/** Every current family with this number in either phone field, in any lab. */
async function familiesWith(phone, transaction) {
  const ten = phone.slice(-10);
  const rows = await model.family.findAll({
    attributes: ["id", "Phone", "CellPhone", "TrainingSet", "TrainingSessionId", "AssignedLab"],
    where: { [Op.or]: [sqlWhere(lastTen("Phone"), ten), sqlWhere(lastTen("CellPhone"), ten)] }, transaction,
  });
  return rows.filter(row => [row.Phone, row.CellPhone].some(value => normalizeCanadianPhone(String(value ?? "")) === phone));
}

/**
 * The family and visit a text belongs to. A family is linked only when it is the only one
 * with this number and this lab has texted it there. A visit is linked only when exactly
 * one unfinished visit fits.
 */
async function match({ sender, phone, transaction, channel = "sms" }) {
  const families = await familiesWith(phone, transaction);
  if (families.length !== 1 || Number(families[0].TrainingSet) || families[0].TrainingSessionId != null) return {};
  const familyId = families[0].id;
  const texts = await model.smsMessage.findAll({
    where: { senderId: sender.id, channel, familyId, toNumber: phone, direction: "out", state: ["accepted", "sent", "delivered"] },
    attributes: ["scheduleId"], transaction,
  });
  if (!texts.length) return {};
  const ids = [...new Set(texts.map(({ scheduleId }) => scheduleId).filter(Boolean))];
  const open = ids.length ? await model.schedule.findAll({ where: { id: ids, FK_Family: familyId }, attributes: ["id", "Completed"], transaction }) : [];
  const current = open.filter(({ Completed }) => !Number(Completed));
  return { familyId, scheduleId: current.length === 1 ? current[0].id : null };
}

async function conversationFor({ sender, phone, at, transaction, channel = "sms", whatsappUserId = null, lastInboundPhoneNumberId = null }) {
  const found = phone ? await match({ sender, phone, transaction, channel }) : {};
  const lookup = channel === "whatsapp" && !phone && whatsappUserId
    ? { senderId: sender.id, channel, whatsappUserId }
    : { senderId: sender.id, channel, phone };
  const latest = !phone && !whatsappUserId ? null : await model.smsConversation.findOne({ where: lookup, order: [["id", "DESC"]], transaction, lock: transaction.LOCK.UPDATE });
  const familyId = found.familyId ?? null;
  // Keep a link staff made by hand only while that family is the only one with the number.
  const holders = latest?.familyId && !familyId && phone ? await familiesWith(phone, transaction) : [];
  const linkStands = holders.length === 1 && !Number(holders[0].TrainingSet) && holders[0].TrainingSessionId == null && Number(holders[0].id) === Number(latest.familyId);
  // Never attach old unidentified texts just because a later message has a match.
  if (latest && (linkStands || (latest.familyId ?? null) === familyId)) {
    const newer = !latest.lastInboundAt || at > new Date(latest.lastInboundAt);
    await latest.update({
      status: "new", outcome: null, resolvedAt: null, resolvedBy: null,
      ...(newer ? { lastInboundAt: at, lastInboundPhoneNumberId } : {}),
      ...(whatsappUserId ? { whatsappUserId } : {}),
      ...(linkStands ? {} : { familyId, scheduleId: found.scheduleId ?? null }),
    }, { transaction });
    return latest;
  }
  return model.smsConversation.create({
    senderId: sender.id, labId: sender.labId, channel, phone, familyId, scheduleId: found.scheduleId ?? null, status: "new", lastInboundAt: at, lastInboundPhoneNumberId,
    ...(whatsappUserId ? { whatsappUserId } : {}),
  }, { transaction });
}

/** Save one incoming text. Returns "saved", "repeat" or "ignored". Throws when it could not be saved. */
async function ingestInbound({ sid, from, to, body, optOutType, numMedia = 0, at = new Date() }) {
  if (!sid || sid.length > 64) return "ignored";
  const owner = await senderFor(to);
  if (!owner || !/^\+\d{8,15}$/.test(from || "")) {
    console.warn(`[SMS] Ignored an incoming text from ${maskPhone(from)}: ${owner ? "not a phone number" : "unknown lab number"}.`);
    return "ignored";
  }
  const keyword = keywordOf(body, optOutType);
  const eventAt = new Date(at);
  return inTransaction(null, async (transaction) => {
    // One text at a time per lab number, in step with sends.
    const sender = await model.smsSender.findOne({ where: { id: owner.id }, transaction, lock: transaction.LOCK.UPDATE });
    // Polling can arrive before the signed webhook and lacks Advanced Opt-Out metadata.
    const existing = await model.smsMessage.findOne({ where: { twilioSid: sid }, transaction, lock: transaction.LOCK.UPDATE });
    if (existing) {
      if (keyword !== "STOP" || existing.type === "OptOut" || existing.direction !== "in" ||
          existing.senderId !== sender.id || existing.fromNumber !== from || existing.toNumber !== to) return "repeat";
      await existing.update({ type: "OptOut" }, { transaction });
    }
    if (keyword) await applyKeyword({ keyword, phone: from, sender, providerEventId: sid, at: eventAt, transaction });
    if (keyword === "STOP") {
      // Not yet handed to Twilio, from any lab.
      await model.smsMessage.update({ state: "failed", errorCode: "OPTED_OUT", completedAt: eventAt },
        { where: { toNumber: from, direction: "out", state: "pending" }, transaction });
    }
    if (existing) return "repeat";
    const conversation = await conversationFor({ sender, phone: from, at: eventAt, transaction });
    const note = Number(numMedia) > 0 ? "[Attachment not downloaded]" : "";
    await model.smsMessage.create({
      senderId: sender.id, labId: sender.labId, conversationId: conversation.id, familyId: conversation.familyId, scheduleId: conversation.scheduleId,
      direction: "in", type: keyword === "STOP" ? "OptOut" : keyword === "START" ? "OptIn" : "Reply",
      body: [String(body || ""), note].filter(Boolean).join(" "), fromNumber: from, toNumber: to, state: "received", twilioSid: sid,
    }, { transaction });
    return "saved";
  });
}

/**
 * Save one incoming WhatsApp message. The sender is the WhatsAppSender row
 * the webhook routed by phone_number_id. `from` is digits without '+', or
 * empty when the parent hid their number behind a WhatsApp username.
 * Returns "saved", "repeat" or "ignored". Throws when it could not be saved.
 */
async function ingestWhatsAppInbound({ id, from, fromUserId = null, body, sender, phoneNumberId = sender?.phoneNumberId, at = new Date() }) {
  if (!id || String(id).length > 191 || !sender) return "ignored";
  const digits = String(from || "").replace(/\D/g, "");
  const eventAt = at == null ? new Date() : new Date(at);
  const keyword = keywordOf(body);
  return inTransaction(null, async (transaction) => {
    const lockedSender = await model.whatsappSender.findOne({ where: { id: sender.id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!lockedSender) return "ignored";
    const existing = await model.smsMessage.findOne({ where: { whatsappId: String(id), channel: "whatsapp" }, transaction, lock: transaction.LOCK.UPDATE });
    if (existing) return "repeat";
    let phone = digits ? `+${digits}` : "";
    // A hidden number reuses the phone an earlier message from this user gave.
    if (!phone && fromUserId) {
      const earlier = await model.smsConversation.findOne({ where: { senderId: lockedSender.id, channel: "whatsapp", whatsappUserId: fromUserId }, order: [["id", "DESC"]], transaction });
      if (earlier?.phone) phone = earlier.phone;
    }
    if (keyword === "STOP" && phone) {
      // STOP blocks the number for both channels and every lab. The message
      // ID does not fit providerEventId, so its hash stands in for it.
      await blockNumber({ phone, labId: lockedSender.labId, source: "whatsapp-stop",
        providerEventId: createHash("sha256").update(String(id)).digest("hex"), at: eventAt, transaction });
      // Not yet handed to either provider, from any lab.
      await model.smsMessage.update({ state: "failed", errorCode: "OPTED_OUT", completedAt: eventAt },
        { where: { toNumber: phone, direction: "out", state: "pending" }, transaction });
    }
    // START never clears a block, and there is no Twilio sender block to open.
    const conversation = await conversationFor({ sender: lockedSender, phone, at: eventAt, transaction, channel: "whatsapp",
      whatsappUserId: fromUserId, lastInboundPhoneNumberId: at == null ? null : phoneNumberId });
    await model.smsMessage.create({
      senderId: lockedSender.id, labId: lockedSender.labId, channel: "whatsapp", whatsappId: String(id),
      conversationId: conversation.id, familyId: conversation.familyId, scheduleId: conversation.scheduleId,
      direction: "in", type: keyword === "STOP" ? "OptOut" : keyword === "START" ? "OptIn" : "Reply",
      body: String(body || ""), fromNumber: phone, toNumber: phoneNumberId === lockedSender.phoneNumberId ? lockedSender.phoneNumber || "" : "", state: "received",
    }, { transaction });
    return "saved";
  });
}

module.exports = { keywordOf, familiesWith, ingestInbound, ingestWhatsAppInbound };
