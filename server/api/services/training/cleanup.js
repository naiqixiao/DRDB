// A closed session doubles as a durable cleanup job. Never retain the inbox,
// visit data, form responses or any trainee identity in the queue.
const { randomUUID } = require("crypto");
const { Op } = require("sequelize");
const db = require("../../models/DRDB");
const read = row => (typeof row.progress === "string" ? JSON.parse(row.progress) : row.progress);
function pending(resources) {
  if (!resources) return {};
  const { calendar, folder, pendingCalendar, pendingFolder, pendingForm, forms = [] } = resources;
  if (!(calendar || folder || pendingCalendar || pendingFolder || pendingForm || forms.length)) return {};
  return {
    cleanup: {
      resources: { calendar, folder, pendingCalendar, pendingFolder, pendingForm, forms },
      attempts: 0
    }
  };
}
const queued = { status: "closed", scenarioVersion: 2, googleAccountId: { [Op.ne]: null } };
async function list(lab) {
  const rows = await db.trainingSession.findAll({
    where: { ...queued, FK_Lab: lab },
    attributes: ["id", "progress", "lastError", "updatedAt"]
  });
  return rows.map(row => ({
    id: row.id,
    error: row.lastError,
    updatedAt: row.updatedAt,
    attempts: read(row).cleanup?.attempts || 0
  }));
}
async function update(id, change) {
  return db.sequelize.transaction(async transaction => {
    const row = await db.trainingSession.findOne({
      where: { id, status: "closed" },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    const job = row && read(row).cleanup;
    if (!job || row.scenarioVersion !== 2 || !row.googleAccountId || !change(row, job)) return;
    row.set("progress", row.googleAccountId ? { cleanup: job } : {});
    row.changed("progress", true);
    await row.save({ transaction });
    return row;
  });
}
async function retry(id, account, googleOps) {
  const lease = randomUUID();
  const row = await update(id, (_, job) => {
    if (job.until > Date.now()) return false;
    Object.assign(job, { lease, until: Date.now() + 600000, attempts: job.attempts + 1 });
    return true;
  });
  if (!row) return;
  let message = null;
  try {
    const client = await account.connection(row.FK_Lab, row.googleAccountId);
    await googleOps(row, read(row).cleanup, client).cleanup();
  } catch (err) {
    message = err.trainingError ? err.message : "Check the training account connection and permissions.";
  }
  await update(id, (current, job) => {
    if (job.lease !== lease) return false;
    delete job.lease;
    delete job.until;
    current.lastError = message;
    if (!message) current.googleAccountId = null;
    return true;
  });
}
async function drain(account, googleOps) {
  const rows = await db.trainingSession.findAll({ where: queued, attributes: ["id"] });
  for (const row of rows) {
    try {
      await retry(row.id, account, googleOps);
    } catch {
      console.warn("Could not update training cleanup job", row.id);
    }
  }
}
module.exports = { pending, list, drain };
