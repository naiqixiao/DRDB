const { Op, literal } = require("sequelize");

const OPEN_STATUSES = ["TBD", "Rescheduling"];

// Adds "the family has no open deferred follow-up" to a Family where clause.
// Used wherever a family's AssignedLab would be cleared.
function withoutDeferredFollowUp(where) {
  return {
    ...where,
    [Op.and]: [
      ...(where[Op.and] || []),
      literal("NOT EXISTS (SELECT 1 FROM `Schedule` pending " +
        "WHERE pending.`FK_Family` = `Family`.`id` AND pending.`Completed` = 0 " +
        "AND pending.`Status` IN ('TBD', 'Rescheduling') AND pending.`DeferredUntil` IS NOT NULL)"),
    ],
  };
}

module.exports = { OPEN_STATUSES, withoutDeferredFollowUp };
