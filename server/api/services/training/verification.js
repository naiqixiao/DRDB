const db = require("../../models/DRDB");
const { Op } = require("sequelize");
const { requireInput } = require("./scenarios");

// Serialize even the first request for a user. Never perform network I/O
// under this lock. An existing start transaction already owns the member row.
async function edit(user, purpose, change, transaction) {
  if (!transaction)
    return db.sequelize.transaction(async tx => {
      const owner = await db.personnel.findByPk(user.id, {
        attributes: ["FK_Lab"],
        transaction: tx,
        lock: tx.LOCK.UPDATE
      });
      requireInput(owner && owner.FK_Lab === user.FK_Lab, "Lab membership changed.", 403);
      return edit(user, purpose, change, tx);
    });
  const where = { FK_Personnel: user.id, purpose };
  const row = await db.trainingVerification.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
  const value =
    row && +row.expiresAt > Date.now()
      ? typeof row.payload === "string"
        ? JSON.parse(row.payload)
        : row.payload
      : null;
  const next = change(value);
  if (!next) {
    if (row) await row.destroy({ transaction });
  } else {
    const fields = { payload: next, expiresAt: new Date(next.expires) };
    if (row) {
      row.set(fields);
      row.changed("payload", true);
      await row.save({ transaction });
    } else await db.trainingVerification.create({ ...where, ...fields }, { transaction });
  }
  return next;
}
const purge = () => db.trainingVerification.destroy({ where: { expiresAt: { [Op.lte]: new Date() } } });
module.exports = { edit, purge };
