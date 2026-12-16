const { countLabel } = require("../utils/plural");
const model = require("../models/DRDB");
const { Op } = require("sequelize");
const asyncHandler = require("express-async-handler");
const moment = require("moment");
const log = require("../controllers/log");

// System-wide defaults (used when a lab has no custom setting)
const DEFAULTS = {
  autoCompletionDays: 2,
  staleScheduleDays: 13,
};

/** Ensures a duration value stays within a reasonable range (1–14 days). */
function clampDays(value, fallback, min = 1, max = 14) {
  const n = parseInt(value, 10);
  if (isNaN(n) || n < min) return fallback;
  if (n > max) return max;
  return n;
}

/**
 * Returns a Map of labId (number) → parsed settings object
 * for every lab that has a LabSettings_<id> row in SystemSetting.
 */
async function getLabSettingsMap() {
  const rows = await model.systemSetting.findAll({
    where: { SettingKey: { [Op.like]: "LabSettings_%" } },
  });

  const map = new Map();
  for (const row of rows) {
    try {
      const labId = parseInt(row.SettingKey.split("_")[1], 10);
      if (!isNaN(labId)) {
        map.set(labId, JSON.parse(row.SettingValue));
      }
    } catch (e) {
      // ignore malformed rows
    }
  }
  return map;
}

/**
 * Given a labSettingsMap, partitions labs for one (feature, duration) pair.
 *
 * Returns:
 *   excludeFromDefault — labIds that must NOT appear in the default-duration
 *                        query (opted-out labs + labs with a non-default duration)
 *   customGroups       — Map<days, labIds[]> for labs that use a non-default
 *                        duration and should each get their own query
 */
function buildGroups(labSettingsMap, featureKey, durationKey, defaultDays) {
  const excludeFromDefault = [];
  const customGroups = new Map();

  for (const [labId, settings] of labSettingsMap) {
    if (settings[featureKey] === false) {
      // Feature disabled — exclude from all queries for this feature
      excludeFromDefault.push(labId);
      continue;
    }

    const days = clampDays(settings[durationKey] ?? defaultDays, defaultDays);

    if (days !== defaultDays) {
      // Non-default duration — give it its own query bucket
      if (!customGroups.has(days)) customGroups.set(days, []);
      customGroups.get(days).push(labId);
      excludeFromDefault.push(labId); // keep out of the default query
    }
    // If days === defaultDays the lab is handled by the default query — no action needed
  }

  return { excludeFromDefault, customGroups };
}

/**
 * Builds a Sequelize where-clause fragment that targets all labs EXCEPT those
 * in excludeFromDefault (and always includes rows where AssignedLab IS NULL).
 */
function defaultLabFilter(excludeFromDefault) {
  if (excludeFromDefault.length === 0) return {};
  return {
    "$Family.AssignedLab$": {
      [Op.or]: [{ [Op.notIn]: excludeFromDefault }, { [Op.is]: null }],
    },
  };
}

/**
 * Builds a Sequelize where-clause fragment that targets only a specific set
 * of labs.
 */
function specificLabFilter(labIds) {
  return { "$Family.AssignedLab$": { [Op.in]: labIds } };
}

// Statuses that step 2 closes after a period of inactivity.
const STALE_STATUSES = ["TBD", "Rescheduling", "No Show", "Cancelled"];

/**
 * Closes stale schedules as Rejected while recording how they were closed
 * (see docs/family-reengagement-plan.md). Status is still set to Rejected so
 * existing reports and workflows are unchanged.
 *
 * One update per prior status, so each row records its own previous status.
 * Each update re-checks the selection conditions, so a schedule staff changed
 * after it was selected is left alone. Returns the number of schedules closed.
 */
async function closeStaleSchedules(ids, cutoff) {
  if (ids.length === 0) return 0;

  const closedAt = new Date();
  let closed = 0;
  await model.sequelize.transaction(async (transaction) => {
    for (const status of STALE_STATUSES) {
      const [count] = await model.schedule.update(
        {
          Status: "Rejected",
          Completed: true,
          ClosedBy: "auto-completion",
          ClosedAt: closedAt,
          StatusBeforeClosure: status,
        },
        {
          where: {
            id: { [Op.in]: ids },
            Status: status,
            Completed: 0,
            updatedAt: { [Op.lt]: cutoff },
            DeferredUntil: null,
          },
          transaction,
        }
      );
      closed += count;
    }
  });
  return closed;
}

exports.closeStaleSchedules = closeStaleSchedules;

// ─────────────────────────────────────────────────────────────────────────────
// Auto Completion
//
// Three sub-operations run in sequence:
//   Op1 — Confirmed schedules whose appointment time has passed by N days
//          → mark Completed
//   Op2 — Stale TBD / Rescheduling / No Show / Cancelled schedules not updated
//          in N days → mark Rejected + Completed. Active deferrals are exempt
//          until staff resolve them.
//   Op3 — Any Rejected schedule still flagged as incomplete → mark Completed
//          (cleanup sweep, no duration; respects opt-out only)
// ─────────────────────────────────────────────────────────────────────────────

exports.autoCompletion = asyncHandler(async (req, res) => {
  const labSettingsMap = await getLabSettingsMap();

  // Build a simple opt-out list for Op3 (no per-lab duration needed)
  const completionOptOutIds = [];
  for (const [labId, settings] of labSettingsMap) {
    if (settings.autoCompletion === false) completionOptOutIds.push(labId);
  }

  // Op1 groups — keyed by autoCompletionDays
  const op1 = buildGroups(
    labSettingsMap,
    "autoCompletion",
    "autoCompletionDays",
    DEFAULTS.autoCompletionDays
  );

  // Op2 groups — keyed by staleScheduleDays (same feature flag)
  const op2 = buildGroups(
    labSettingsMap,
    "autoCompletion",
    "staleScheduleDays",
    DEFAULTS.staleScheduleDays
  );

  // ── Op 1 ──────────────────────────────────────────────────────────────────
  const runCompletion = async (days, labFilter) => {
    const schedules = await model.schedule.findAll({
      attributes: ["id"],
      raw: true,
      include: [model.family],
      where: {
        Status: "Confirmed",
        Completed: 0,
        AppointmentTime: {
          [Op.lt]: moment().subtract(days, "days").startOf("day").toDate(),
        },
        ...labFilter,
      },
    });

    const ids = schedules.map((s) => s.id);
    if (ids.length > 0) {
      await model.schedule.update(
        { Completed: 1 },
        { where: { id: { [Op.in]: ids } } }
      );
      await log.createLog(
        "Auto Completion",
        {},
        `marked ${countLabel(ids.length, "schedule")} as Completed (threshold: ${days} days after appointment).`
      );
    }
  };

  // ── Op 2 ──────────────────────────────────────────────────────────────────
  const runStaleRejection = async (days, labFilter) => {
    const cutoff = moment().subtract(days, "days").startOf("day").toDate();
    const schedules = await model.schedule.findAll({
      attributes: ["id"],
      raw: true,
      include: [model.family],
      where: {
        Status: { [Op.in]: STALE_STATUSES },
        Completed: 0,
        updatedAt: { [Op.lt]: cutoff },
        DeferredUntil: null,
        ...labFilter,
      },
    });

    const closed = await closeStaleSchedules(schedules.map((s) => s.id), cutoff);
    if (closed > 0) {
      await log.createLog(
        "Auto Completion",
        {},
        `closed ${countLabel(closed, "stale schedule")} as Rejected (threshold: ${days} days inactive).`
      );
    }
  };

  // ── Op 3 ──────────────────────────────────────────────────────────────────
  const runOrphanCompletion = async (labFilter) => {
    const schedules = await model.schedule.findAll({
      attributes: ["id"],
      raw: true,
      include: [model.family],
      where: {
        Status: "Rejected",
        Completed: false,
        ...labFilter,
      },
    });

    const ids = schedules.map((s) => s.id);
    if (ids.length > 0) {
      await model.schedule.update(
        { Completed: true },
        { where: { id: { [Op.in]: ids } } }
      );
      await log.createLog(
        "Auto Completion",
        {},
        `marked ${countLabel(ids.length, "rejected schedule")} as Completed (cleanup sweep).`
      );
    }
  };

  try {
    // Op 1 — default + custom duration sweeps
    await runCompletion(
      DEFAULTS.autoCompletionDays,
      defaultLabFilter(op1.excludeFromDefault)
    );
    for (const [days, labIds] of op1.customGroups) {
      await runCompletion(days, specificLabFilter(labIds));
    }

    // Op 2 — default + custom duration sweeps
    await runStaleRejection(
      DEFAULTS.staleScheduleDays,
      defaultLabFilter(op2.excludeFromDefault)
    );
    for (const [days, labIds] of op2.customGroups) {
      await runStaleRejection(days, specificLabFilter(labIds));
    }

    // Op 3 — single sweep excluding opted-out labs only
    await runOrphanCompletion(
      completionOptOutIds.length > 0
        ? {
            "$Family.AssignedLab$": {
              [Op.or]: [
                { [Op.notIn]: completionOptOutIds },
                { [Op.is]: null },
              ],
            },
          }
        : {}
    );

    if (res) {
      res.status(200).json({ message: "Auto completion complete." });
    }
  } catch (error) {
    console.error("Auto-completion error:", error);
    // Rethrow so the cron runner records the failure in the activity log.
    throw error;
  }
});
