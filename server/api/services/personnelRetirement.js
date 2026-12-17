const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { recordPersonnelHistory } = require("./personnelHistoryService");

const AUTO_RETIRE_EXEMPT_ROLES = ["PI", "Admin"];

// Shared retirement path for the manual delete below and the nightly
// auto-retire job. Resets the password, closes out study assignments in the
// history timeline, revokes experimenter roles, and marks the account
// retired and inactive. Safe to call on an already-retired record.
async function retirePersonnel(model, id, { actorId = null, eligibility, transaction: outer } = {}) {
  const hashPassword = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);

  const retire = async (transaction) => {
    // Recheck after hashing. A login, promotion or competing retirement may
    // have committed since the scan. Keep the row locked through revocation.
    const options = { transaction, lock: true };
    const personnel = eligibility
      ? await model.personnel.findOne({ ...options, where: { id, ...eligibility } })
      : await model.personnel.findByPk(id, options);
    if (!personnel) return null;

    const assignments = await model.experimenter.findAll({
      where: { FK_Experimenter: personnel.id },
      transaction,
    });
    const studyIds = [...new Set(assignments.map((assignment) => assignment.FK_Study))];
    const studies = studyIds.length
      ? await model.study.findAll({ where: { id: studyIds }, transaction })
      : [];

    // Repeated retirement requests must not create duplicate end events.
    if (!personnel.Retired) {
      for (const study of studies) {
        await recordPersonnelHistory(model, {
          FK_Personnel: personnel.id,
          FK_Lab: personnel.FK_Lab,
          EventType: "project_ended",
          FK_Study: study.id,
          StudyName: study.StudyName,
          CreatedBy: actorId,
        }, { transaction });
      }
    }

    await personnel.update({ Password: hashPassword, Retired: true, Active: false }, { transaction });
    await model.experimenter.destroy({
      where: { FK_Experimenter: personnel.id },
      transaction,
    });
    return personnel;
  };
  return outer ? retire(outer) : model.sequelize.transaction(retire);
}

module.exports = { retirePersonnel, AUTO_RETIRE_EXEMPT_ROLES };
