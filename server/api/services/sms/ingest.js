const { where: sqlWhere, fn, col, Op } = require("sequelize");
const model = require("../../models/DRDB");
const { normalizeCanadianPhone, maskPhone } = require("./phone");
const { inTransaction, applyKeyword } = require("./suppression");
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
async function match({ sender, phone, transaction }) {
  const families = await familiesWith(phone, transaction);
  if (families.length !== 1 || Number(families[0].TrainingSet) || families[0].TrainingSessionId != null) return {};
  const familyId = families[0].id;
  const texts = await model.smsMessage.findAll({
    where: { senderId: sender.id, familyId, toNumber: phone, direction: "out", state: ["accepted", "sent", "delivered"] },
    attributes: ["scheduleId"], transaction,
  });
  if (!texts.length) return {};
  const ids = [...new Set(texts.map(({ scheduleId }) => scheduleId).filter(Boolean))];
  const open = ids.length ? await model.schedule.findAll({ where: { id: ids, FK_Family: familyId }, attributes: ["id", "Completed"], transaction }) : [];
  const current = open.filter(({ Completed }) => !Number(Completed));
  return { familyId, scheduleId: current.length === 1 ? current[0].id : null };
}

async function conversationFor({ sender, phone, at, transaction }) {
  const found = await match({ sender, phone, transaction });
  const latest = await model.smsConversation.findOne({ where: { senderId: sender.id, phone }, order: [["id", "DESC"]], transaction, lock: transaction.LOCK.UPDATE });
  const familyId = found.familyId ?? null;
  // Keep a link staff made by hand only while that family is the only one with the number.
  const holders = latest?.familyId && !familyId ? await familiesWith(phone, transaction) : [];
  const linkStands = holders.length === 1 && !Number(holders[0].TrainingSet) && holders[0].TrainingSessionId == null && Number(holders[0].id) === Number(latest.familyId);
  // Never attach old unidentified texts just because a later message has a match.
  if (latest && (linkStands || (latest.familyId ?? null) === familyId)) {
    const newer = !latest.lastInboundAt || at > new Date(latest.lastInboundAt);
    await latest.update({
      status: "new", outcome: null, resolvedAt: null, resolvedBy: null,
      ...(newer ? { lastInboundAt: at } : {}),
      ...(linkStands ? {} : { familyId, scheduleId: found.scheduleId ?? null }),
    }, { transaction });
    return latest;
  }
  return model.smsConversation.create({
    senderId: sender.id, labId: sender.labId, phone, familyId, scheduleId: found.scheduleId ?? null, status: "new", lastInboundAt: at,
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

module.exports = { keywordOf, familiesWith, ingestInbound };
