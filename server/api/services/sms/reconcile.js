const { Op } = require("sequelize");
const model = require("../../models/DRDB");
const client = require("./twilioClient");
const { ingestInbound } = require("./ingest");
const { recordStatus, FINAL } = require("./delivery");
const { numbersOf } = require("./senders");

// Runs every five minutes, also while outbound texting is off, so replies and opt-outs
// are never missed. It never sends or resends anything.

const MINUTE = 60 * 1000;
const OVERLAP_MS = 60 * MINUTE;
const FIRST_LOOK_MS = 24 * 60 * MINUTE;
const BATCH = 50;
let running = null;

/** Read incoming texts since the last complete pass. The cursor moves only when all were saved. */
async function syncSender(sender, startedAt) {
  const since = new Date(+new Date(sender.syncCursor || +new Date(sender.createdAt) - FIRST_LOOK_MS + OVERLAP_MS) - OVERLAP_MS);
  const rows = [];
  for (const to of numbersOf(sender)) rows.push(...(await client.listMessages({ to, since })).filter(({ direction }) => direction === "inbound"));
  const time = row => new Date(row.dateSent || row.dateCreated || startedAt);
  rows.sort((a, b) => time(a) - time(b));
  for (const row of rows) await ingestInbound({ ...row, at: time(row) });
  // Only if the number is still the one that was read.
  await model.smsSender.update({ lastSyncAt: startedAt, syncCursor: startedAt, syncError: null }, { where: { id: sender.id, phoneNumber: sender.phoneNumber } });
}

/** Close messages whose send was interrupted. Covers both channels. */
async function settleInterrupted(now) {
  // Never handed to the provider.
  await model.smsMessage.update({ state: "failed", errorCode: "NOT_SENT", completedAt: now },
    { where: { state: "pending", createdAt: { [Op.lt]: new Date(+now - 10 * MINUTE) } } });
  // Handed over, answer unknown. Staff decide; a callback may still settle it.
  await model.smsMessage.update({ state: "uncertain" },
    { where: { state: "dispatching", dispatchedAt: { [Op.lt]: new Date(+now - 5 * MINUTE) } } });
}

async function checkDeliveries(now) {
  const rows = await model.smsMessage.findAll({
    where: { channel: "sms", direction: "out", state: { [Op.notIn]: FINAL }, twilioSid: { [Op.ne]: null }, acceptedAt: { [Op.gt]: new Date(+now - 7 * 24 * 60 * MINUTE) } },
    order: [["updatedAt", "ASC"]], limit: BATCH,
  });
  for (const row of rows) {
    try {
      const found = await client.fetchMessage(row.twilioSid);
      await recordStatus({ reference: row.reference, sid: row.twilioSid, status: found.status, errorCode: found.errorCode });
    } catch (error) {
      // One text that cannot be checked must not hold up the others.
      console.warn(`[SMS] Text ${row.id} could not be checked: ${error.code || error.name}`);
    }
    await touch(row);
  }
}

// Move a checked row to the back of the queue, so one stuck text cannot hold up the rest.
const touch = async (row) => { row.changed("updatedAt", true); await row.save({ fields: ["updatedAt"] }); };

/** DRDB keeps the text; Twilio does not need it once the text is saved or finished. */
async function redact() {
  const rows = await model.smsMessage.findAll({
    where: { providerRedactedAt: null, channel: "sms", twilioSid: { [Op.ne]: null }, state: ["received", ...FINAL] },
    order: [["updatedAt", "ASC"]], limit: BATCH,
  });
  let failed = 0;
  for (const row of rows) {
    try {
      await client.redactMessage(row.twilioSid);
      await row.update({ providerRedactedAt: new Date() });
    } catch {
      failed += 1;
      await touch(row);
    }
  }
  if (failed) console.warn(`[SMS] ${failed} text(s) could not be removed from Twilio. The next run tries again.`);
}

async function run() {
  const now = new Date();
  await settleInterrupted(now);
  if (!client.configured()) return;
  for (const sender of await model.smsSender.findAll()) {
    try {
      await syncSender(sender, new Date());
    } catch (error) {
      const code = String(error.code || error.name || "ERROR").slice(0, 160);
      console.warn(`[SMS] Synchronization failed for lab ${sender.labId}: ${code}`);
      await model.smsSender.update({ syncError: code }, { where: { id: sender.id } });
    }
  }
  for (const step of [() => checkDeliveries(now), redact]) {
    try { await step(); } catch (error) { console.warn(`[SMS] Reconciliation step failed: ${error.code || error.name}`); }
  }
}

function syncAll() {
  running ||= run().finally(() => { running = null; });
  return running;
}

module.exports = { syncAll, settleInterrupted };
