const { UniqueConstraintError } = require("sequelize");
const model = require("../../models/DRDB");

// Number blocks (all labs), sender blocks (Twilio's own, per lab number).
// Neither ever changes email preferences or Family.NoMoreContact.

const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const RETRYABLE = ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "ER_CHECKREAD"];
const collided = error => error instanceof UniqueConstraintError ||
  RETRYABLE.includes(error?.original?.code || error?.parent?.code);

// Two texts from one number can arrive together. The loser starts over and finds
// the winner's rows, so no opt-out is lost. An outer transaction retries itself.
async function inTransaction(transaction, work) {
  if (transaction) return work(transaction);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await model.sequelize.transaction(work);
    } catch (error) {
      if (attempt === 6 || !collided(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, 20 * attempt + Math.random() * 30));
    }
  }
}
const locked = transaction => ({ transaction, lock: transaction.LOCK.UPDATE });

const activeBlock = (phone, transaction) => model.smsOptOut.findOne({ where: { activePhone: phone }, transaction });

/**
 * Block a number for every lab. Works for numbers DRDB cannot match to a family.
 * Safe to repeat: a provider event is recorded once, and an event older than a
 * documented reinstatement is kept as history without blocking again.
 */
async function blockNumber({ phone, labId = null, source, providerEventId = null, at = new Date(), actorId = null, evidence = null, transaction }) {
  if (!/^\+\d{8,15}$/.test(phone || "")) fail(400, "INVALID_NUMBER", "A normalized number is required.");
  const eventAt = new Date(at);
  return inTransaction(transaction, async (t) => {
    if (providerEventId) {
      const seen = await model.smsOptOut.findOne({ where: { providerEventId }, transaction: t });
      if (seen) return seen;
    }
    const active = await model.smsOptOut.findOne({ where: { activePhone: phone }, ...locked(t) });
    if (active) {
      // Remember the newest request, so clearing an older one cannot lift it.
      if (eventAt > new Date(active.blockedAt)) await active.update({ blockedAt: eventAt }, { transaction: t });
      return active;
    }
    const last = await model.smsOptOut.findOne({ where: { phone }, order: [["clearedAt", "DESC"]], ...locked(t) });
    const superseded = last?.clearedAt && eventAt <= new Date(last.clearedAt);
    return model.smsOptOut.create({
      phone, activePhone: superseded ? null : phone, labId, source, providerEventId, blockedAt: eventAt, blockedBy: actorId, evidence,
      ...(superseded ? { clearedAt: last.clearedAt, clearedBy: last.clearedBy } : {}),
    }, { transaction: t });
  });
}

/** Mirror Twilio's block for one lab number. Events that arrive late never undo a newer one. */
async function recordSenderStatus({ senderId, phone, status, at = new Date(), transaction }) {
  if (!["blocked", "open"].includes(status)) throw new Error("Unknown sender status.");
  const eventAt = new Date(at);
  return inTransaction(transaction, async (t) => {
    const [row, created] = await model.smsSenderBlock.findOrCreate({
      where: { senderId, phone },
      defaults: { status, lastEventAt: eventAt, resumeRequestedAt: status === "open" ? eventAt : null },
      transaction: t,
    });
    if (created) return row;
    await row.reload(locked(t));
    const last = new Date(row.lastEventAt);
    // On a tie the block wins.
    if (eventAt < last || (+eventAt === +last && status === "open")) return row;
    return row.update({ status, lastEventAt: eventAt, ...(status === "open" ? { resumeRequestedAt: eventAt } : {}) }, { transaction: t });
  });
}

/**
 * STOP and similar keywords. The number block and the sender block are saved together.
 * START only updates the sender it was sent to; the number stays blocked for
 * every lab until a reviewer records renewed authorization.
 */
async function applyKeyword({ keyword, phone, sender, providerEventId, at, transaction }) {
  return inTransaction(transaction, async (t) => {
    if (keyword === "STOP") {
      const block = await blockNumber({ phone, labId: sender.labId, source: "stop-keyword", providerEventId, at, transaction: t });
      await recordSenderStatus({ senderId: sender.id, phone, status: "blocked", at, transaction: t });
      return block;
    }
    if (keyword === "START") return recordSenderStatus({ senderId: sender.id, phone, status: "open", at, transaction: t });
    return null;
  });
}

/** Twilio refused a send because the number opted out. */
async function applyProviderRefusal({ phone, sender, at, transaction }) {
  return inTransaction(transaction, async (t) => {
    await recordSenderStatus({ senderId: sender.id, phone, status: "blocked", at, transaction: t });
    return blockNumber({ phone, labId: sender.labId, source: "provider-21610", at, transaction: t });
  });
}

/** Documented reinstatement of one number. Clears only this block. */
async function clearNumberBlock({ phone, actorId, evidence, expectedId, expectedBlockedAt, now = new Date(), transaction }) {
  if (!actorId) fail(400, "REVIEWER_REQUIRED", "A reviewer is required.");
  if (typeof evidence !== "string" || !evidence.trim()) fail(400, "EVIDENCE_REQUIRED", "Record the evidence for resuming texts.");
  return inTransaction(transaction, async (t) => {
    const block = await model.smsOptOut.findOne({ where: { activePhone: phone }, ...locked(t) });
    if (!block) fail(404, "NOT_BLOCKED", "This number is not blocked.");
    // The reviewer must have seen this block, including any later STOP.
    if ((expectedId !== undefined && Number(block.id) !== Number(expectedId)) ||
        (expectedBlockedAt !== undefined && +new Date(expectedBlockedAt) !== +new Date(block.blockedAt))) fail(409, "BLOCK_CHANGED", "The block changed. Review it again.");
    return block.update({ activePhone: null, clearedAt: now, clearedBy: actorId, evidence: evidence.trim() }, { transaction: t });
  });
}

module.exports = { inTransaction, activeBlock, blockNumber, recordSenderStatus, applyKeyword, applyProviderRefusal, clearNumberBlock };
