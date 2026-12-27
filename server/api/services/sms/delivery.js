const model = require("../../models/DRDB");
const { inTransaction, applyProviderRefusal } = require("./suppression");

// One place moves an outgoing text between states, whether the news comes from
// the send itself, a webhook or the poller. States only move forward.
const RANK = { pending: 0, dispatching: 1, uncertain: 1, accepted: 2, sent: 3, undelivered: 4, failed: 4, delivered: 4 };
const FINAL = ["delivered", "undelivered", "failed"];
const STATE = {
  accepted: "accepted", scheduled: "accepted", queued: "accepted", sending: "accepted",
  sent: "sent", delivered: "delivered", read: "delivered", undelivered: "undelivered", failed: "failed", canceled: "failed",
};

/**
 * Record a provider status. Repeats and late events are harmless. Returns null when
 * the message is unknown, or when the event names another message than the one saved.
 * `channel` limits the match to sms (Twilio SID) or whatsapp (WhatsApp message ID).
 */
async function recordStatus({ reference, sid, status, errorCode, at = new Date(), sender: expectedSender, channel = "sms" }) {
  const state = STATE[status];
  if (!state || (!reference && !sid)) return null;
  const code = errorCode ? String(errorCode).slice(0, 16) : null;
  return inTransaction(null, async (transaction) => {
    const message = await model.smsMessage.findOne({
      where: { direction: "out", channel, ...(reference ? { reference } : channel === "whatsapp" ? { whatsappId: sid } : { twilioSid: sid }) }, transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!message || (expectedSender && Number(message.senderId) !== Number(expectedSender.id))) return null;
    if (sid && channel === "sms" && message.twilioSid && message.twilioSid !== sid) return null;
    if (sid && channel === "whatsapp" && message.whatsappId && message.whatsappId !== sid) return null;
    const changes = {};
    if (sid && channel === "sms" && !message.twilioSid) changes.twilioSid = sid;
    if (sid && channel === "whatsapp" && !message.whatsappId) changes.whatsappId = sid;
    const seen = await model.smsDeliveryEvent.findOne({ where: { messageId: message.id, status }, transaction });
    if (!seen) await model.smsDeliveryEvent.create({ messageId: message.id, status, errorCode: code, eventAt: at }, { transaction });
    if (RANK[state] > RANK[message.state]) {
      Object.assign(changes, { state, errorCode: code });
      if (!message.acceptedAt && state !== "failed") changes.acceptedAt = at;
      if (FINAL.includes(state)) changes.completedAt = at;
    }
    if (Object.keys(changes).length) await message.update(changes, { transaction });
    // Twilio's opt-out code applies to texts only.
    if (channel !== "whatsapp" && code === "21610") {
      await applyProviderRefusal({ phone: message.toNumber, sender: { id: message.senderId, labId: message.labId }, at, transaction });
    }
    return message;
  });
}

module.exports = { FINAL, recordStatus };
