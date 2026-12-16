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

// SystemSetting key recording the last successful (fully completed) sweep.
// Written only after every operation finishes, so a crash mid-run leaves it
// stale and P1's startup catch-up can retry.
const LAST_RUN_KEY = "AutoCompletionLastRun";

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
      const settings = JSON.parse(row.SettingValue);
      if (!isNaN(labId) && settings && typeof settings === "object" && !Array.isArray(settings)) {
        map.set(labId, settings);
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
// NOTE: `Rescheduled` is intentionally NOT here — it means the appointment was
// replaced and is Completed at the transition (scheduleService.updateSchedule),
// so routing it through step 2 would wrongly rewrite it to `Rejected`.
// `Interested` and `Left a message` are active outreach states: P0 reports them
// (see countReportOnlyBacklog) and only closes them after staff approval (P2).
const STALE_STATUSES = ["TBD", "Rescheduling", "No Show", "Cancelled"];

/**
 * Re-selects the candidate ids that STILL satisfy the schedule-field guards
 * and the lab-membership filter, holding a row lock for the rest of the
 * transaction. Because the same `Family.AssignedLab` filter used to select the
 * rows is re-applied under the lock, a family reassigned to an opted-out lab
 * (or a schedule edited by staff) between selection and write is dropped.
 *
 * This is the write-time eligibility guard required for all three operations.
 */
async function selectStillEligible(candidateIds, baseWhere, labFilter, transaction) {
  if (!candidateIds || candidateIds.length === 0) return [];
  const rows = await model.schedule.findAll({
    attributes: ["id"],
    raw: true,
    include: [model.family],
    where: {
      id: { [Op.in]: candidateIds },
      ...baseWhere,
      ...(labFilter || {}),
    },
    lock: true,
    transaction,
  });
  return rows.map((r) => r.id);
}

/**
 * Closes stale schedules as Rejected while recording how they were closed
 * (see docs/family-reengagement-plan.md). Status is still set to Rejected so
 * existing reports and workflows are unchanged.
 *
 * `ids` is the exact set to act on (the live sweep's fresh selection, or a
 * reviewed backfill set). Eligibility — both schedule fields AND lab
 * membership — is re-checked under a row lock before any write, so a schedule
 * changed by staff, or a family reassigned to an opted-out lab, is left alone.
 * One update per prior status so each row records its own previous status.
 * Returns the number of schedules actually closed.
 */
async function closeStaleSchedules(ids, cutoff, labFilter = {}) {
  if (!ids || ids.length === 0) return 0;

  const closedAt = new Date();
  let closed = 0;
  await model.sequelize.transaction(async (transaction) => {
    const eligible = await selectStillEligible(
      ids,
      {
        Status: { [Op.in]: STALE_STATUSES },
        Completed: 0,
        updatedAt: { [Op.lt]: cutoff },
        DeferredUntil: null,
      },
      labFilter,
      transaction
    );
    if (eligible.length === 0) return;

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
            id: { [Op.in]: eligible },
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

/**
 * Counts the backlog that P0 deliberately does NOT auto-close:
 *   - `Confirmed` rows with no appointment time (no trustworthy repair source
 *     yet — see docs/auto-completion-orphans-plan.md).
 *   - `Interested` / `Left a message` outreach rows (pending staff approval).
 * Read-only, runs across all labs (including opt-outs) so the backlog and any
 * opted-out lab's pile-up is visible in the run summary. P2 replaces this log
 * line with the dashboard breakdown.
 */
async function countReportOnlyBacklog() {
  const confirmedNoTime = await model.schedule.count({
    where: { Completed: 0, Status: "Confirmed", AppointmentTime: null },
  });
  const outreach = await model.schedule.count({
    where: { Completed: 0, Status: { [Op.in]: ["Interested", "Left a message"] } },
  });
  return { confirmedNoTime, outreach };
}

/**
 * Records a successful sweep. Only called after every operation completes; a
 * failed run rethrows before reaching here, leaving the marker stale.
 */
async function markRunSuccess() {
  const stamp = new Date().toISOString();
  await model.systemSetting.upsert({ SettingKey: LAST_RUN_KEY, SettingValue: stamp });
}

exports.markRunSuccess = markRunSuccess;
exports.LAST_RUN_KEY = LAST_RUN_KEY;

// ─────────────────────────────────────────────────────────────────────────────
// Auto Completion
//
// Three sub-operations run in sequence. Each re-checks eligibility at write
// time (schedule fields AND lab membership) under a row lock, so a schedule
// edited by staff, or a family reassigned to an opted-out lab between selection
// and update, is left alone.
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
    const cutoffDate = moment().subtract(days, "days").startOf("day").toDate();
    let completed = 0;

    await model.sequelize.transaction(async (transaction) => {
      // Select under a row lock so the lab membership cannot change before the
      // write; then re-assert the schedule-field guards in the update WHERE.
      const rows = await model.schedule.findAll({
        attributes: ["id"],
        raw: true,
        include: [model.family],
        where: {
          Status: "Confirmed",
          Completed: 0,
          AppointmentTime: { [Op.lt]: cutoffDate },
          ...labFilter,
        },
        lock: true,
        transaction,
      });

      const ids = rows.map((s) => s.id);
      if (ids.length > 0) {
        const [count] = await model.schedule.update(
          { Completed: 1 },
          {
            where: {
              id: { [Op.in]: ids },
              Status: "Confirmed",
              Completed: 0,
              AppointmentTime: { [Op.lt]: cutoffDate },
            },
            transaction,
          }
        );
        completed = count;
      }
    });

    if (completed > 0) {
      await log.createLog(
        "Auto Completion",
        {},
        `marked ${countLabel(completed, "schedule")} as Completed (threshold: ${days} days after appointment).`
      );
    }

    return completed;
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

    // closeStaleSchedules re-checks schedule fields AND lab membership before
    // writing, and returns the number it actually closed.
    const closed = await closeStaleSchedules(
      schedules.map((s) => s.id),
      cutoff,
      labFilter
    );
    if (closed > 0) {
      await log.createLog(
        "Auto Completion",
        {},
        `closed ${countLabel(closed, "stale schedule")} as Rejected (threshold: ${days} days inactive).`
      );
    }
    return closed;
  };

  // ── Op 3 ──────────────────────────────────────────────────────────────────
  const runOrphanCompletion = async (labFilter) => {
    let completed = 0;

    await model.sequelize.transaction(async (transaction) => {
      const rows = await model.schedule.findAll({
        attributes: ["id"],
        raw: true,
        include: [model.family],
        where: {
          Status: "Rejected",
          Completed: false,
          ...labFilter,
        },
        lock: true,
        transaction,
      });

      const ids = rows.map((s) => s.id);
      if (ids.length > 0) {
        const [count] = await model.schedule.update(
          { Completed: true },
          {
            where: {
              id: { [Op.in]: ids },
              Status: "Rejected",
              Completed: false,
            },
            transaction,
          }
        );
        completed = count;
      }
    });

    if (completed > 0) {
      await log.createLog(
        "Auto Completion",
        {},
        `marked ${countLabel(completed, "rejected schedule")} as Completed (cleanup sweep).`
      );
    }

    return completed;
  };

  try {
    let op1Completed = 0;
    let op2Closed = 0;
    let op3Completed = 0;

    // Op 1 — default + custom duration sweeps
    op1Completed += await runCompletion(
      DEFAULTS.autoCompletionDays,
      defaultLabFilter(op1.excludeFromDefault)
    );
    for (const [days, labIds] of op1.customGroups) {
      op1Completed += await runCompletion(days, specificLabFilter(labIds));
    }

    // Op 2 — default + custom duration sweeps
    op2Closed += await runStaleRejection(
      DEFAULTS.staleScheduleDays,
      defaultLabFilter(op2.excludeFromDefault)
    );
    for (const [days, labIds] of op2.customGroups) {
      op2Closed += await runStaleRejection(days, specificLabFilter(labIds));
    }

    // Op 3 — single sweep excluding opted-out labs only
    op3Completed += await runOrphanCompletion(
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

    const { confirmedNoTime, outreach } = await countReportOnlyBacklog();

    await markRunSuccess();

    await log.createLog(
      "Auto Completion",
      {},
      `run complete: ${op1Completed} confirmed→Completed, ${op2Closed} stale→Rejected, ${op3Completed} rejected→Completed. Report-only backlog: ${confirmedNoTime} Confirmed without appointment time, ${outreach} Interested/Left a message.`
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

// ─────────────────────────────────────────────────────────────────────────────
// P1 — staleness guard shared by the nightly cron and a boot-time catch-up.
//
// A successful sweep sets AutoCompletionLastRun. Both the `past-appt-completion`
// cron and the startup check call runIfStale(), so the sweep runs at most once
// inside this window and self-heals after downtime (server down across the
// nightly run, or restarted mid-day). Threshold defaults to 20h (< 24h) so a
// normally-scheduled daily run always exceeds it, and is overridable via
// AUTO_COMPLETION_CATCHUP_HOURS.
// ─────────────────────────────────────────────────────────────────────────────

const CATCHUP_MAX_AGE_HOURS =
  Number(process.env.AUTO_COMPLETION_CATCHUP_HOURS) > 0
    ? Number(process.env.AUTO_COMPLETION_CATCHUP_HOURS)
    : 20;
const CATCHUP_MAX_AGE_MS = CATCHUP_MAX_AGE_HOURS * 60 * 60 * 1000;

/** Returns the last successful run time, or null if never recorded. */
async function getLastRun() {
  const rows = await model.systemSetting.findAll({
    where: { SettingKey: LAST_RUN_KEY },
  });
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row || !row.SettingValue) return null;
  const t = new Date(row.SettingValue);
  return isNaN(t.getTime()) ? null : t;
}

// In-process guard so the cron and startup paths cannot run the sweep at once.
let catchUpRunning = false;

/**
 * Runs autoCompletion() only if the last successful sweep is missing or older
 * than the catch-up window. The sweep itself writes the success marker, so a
 * run started here re-arms the guard. Errors propagate to the caller (the cron
 * runner / startup catch-up records them in the activity log).
 */
async function runIfStale(source = "manual") {
  const last = await getLastRun();
  const age = last ? Date.now() - last.getTime() : Infinity;

  if (age < CATCHUP_MAX_AGE_MS) {
    console.log(
      `[Auto-completion] ${source}: skipped, last run ${Math.round(age / 3600000)}h ago.`
    );
    return { ran: false, reason: "recent", last };
  }

  if (catchUpRunning) {
    console.log(`[Auto-completion] ${source}: skipped, a run is already in progress.`);
    return { ran: false, reason: "in-progress" };
  }

  catchUpRunning = true;
  try {
    console.log(
      `[Auto-completion] ${source}: last run ${last ? new Date(last).toISOString() : "never"} — running sweep.`
    );
    await exports.autoCompletion();
    return { ran: true, last };
  } finally {
    catchUpRunning = false;
  }
}

exports.getLastRun = getLastRun;
exports.runIfStale = runIfStale;
exports.CATCHUP_MAX_AGE_MS = CATCHUP_MAX_AGE_MS;
