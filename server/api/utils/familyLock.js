const { withoutDeferredFollowUp } = require("./deferredFollowUp");
const model = require("../models/DRDB");

// A family with an AssignedLab is locked to that lab: no other lab may recruit
// or book them until it is released.

async function assertFamilyAvailable(familyId, labId, transaction) {
  if (!familyId || !labId) return;
  const family = await model.family.findByPk(familyId, {
    attributes: ["id", "AssignedLab"], transaction, lock: true,
  });
  if (!family?.AssignedLab || Number(family.AssignedLab) === Number(labId)) return;
  const other = await model.lab.findByPk(family.AssignedLab, { attributes: ["LabName"], transaction });
  throw Object.assign(
    new Error(`This family is currently booked with ${other?.LabName || "another lab"}. Check with that lab before scheduling.`),
    { status: 409 }
  );
}

// Releases the lab's own lock only, and keeps it while the family still has an
// open confirmed visit or deferred follow-up.
async function releaseFamilyLock(familyId, labId, { transaction } = {}) {
  if (!familyId) return;
  const confirmed = await model.schedule.count({
    where: { FK_Family: familyId, Completed: 0, Status: "Confirmed" }, transaction,
  });
  if (confirmed) return;
  const where = { id: familyId };
  if (labId) where.AssignedLab = labId;
  await model.family.update({ AssignedLab: null }, { where: withoutDeferredFollowUp(where), transaction });
}

module.exports = { assertFamilyAvailable, releaseFamilyLock };
