const crypto = require("crypto");
const { countLabel } = require("../utils/plural");
const model = require("../models/DRDB");
const { Op, QueryTypes } = require("sequelize");
const asyncHandler = require("express-async-handler");
const moment = require("moment-timezone");
const log = require("../controllers/log");
const { OPEN_STATUSES } = require("../utils/deferredFollowUp");

// Outreach states P0 reports but only closes when a lab opts into outreachStaleDays.
const OUTREACH_STATUSES = ["Interested", "Left a message"];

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

function optInDays(value) {
  return Number.isInteger(value) && value >= 1 && value <= 365 ? value : null;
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
      const labId = Number(/^LabSettings_([1-9]\d*)$/.exec(row.SettingKey)?.[1]);
      const settings = JSON.parse(row.SettingValue);
      if (Number.isSafeInteger(labId) && settings && typeof settings === "object" && !Array.isArray(settings)) {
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
 * Shared, write-guarded closer: marks the given schedules Rejected + Completed
 * and records how each was closed. `guards` are the non-status eligibility
 * conditions (e.g. { Completed: 0, updatedAt: {Op.lt: cutoff}, DeferredUntil: null });
 * `statusList` are the prior statuses to attribute via StatusBeforeClosure.
 *
 * Eligibility (status + guards + lab membership) is re-checked under a row lock
 * before the write, so a schedule edited by staff, or a family reassigned to an
 * opted-out lab between selection and update, is left alone. This is the write
 * path for every rejection sweep (stale, expired deferrals, outreach, opt-out
 * ceiling). Returns the number actually closed.
 */
async function closeAsRejected(ids, guards, statusList, labFilter = {}) {
  if (!ids || ids.length === 0) return 0;

  const closedAt = new Date();
  let closed = 0;
  let pendingHolds = [];
  await model.sequelize.transaction(async (transaction) => {
    const eligible = await selectStillEligible(
      ids,
      { Status: { [Op.in]: statusList }, ...guards },
      labFilter,
      transaction
    );
    if (eligible.length === 0) return;

    for (const status of statusList) {
      const [count] = await model.schedule.update(
        {
          Status: "Rejected",
          Completed: true,
          ClosedBy: "auto-completion",
          ClosedAt: closedAt,
          StatusBeforeClosure: status,
        },
        {
          where: { id: { [Op.in]: eligible }, Status: status, ...guards },
          transaction,
        }
      );
      closed += count;
    }
    if (closed) {
      pendingHolds = await require("../services/scheduleTimeOfferService").queueRejectedHolds(eligible, transaction);
    }
  });
  if (pendingHolds.length) {
    await require("../services/scheduleTimeOfferService").removeQueuedHolds(pendingHolds);
  }
  return closed;
}

/**
 * Closes stale (non-deferred) schedules as Rejected. Thin wrapper over
 * closeAsRejected with the classic stale guard. Kept as the stable entry point
 * for the reviewed backfill and existing callers.
 */
async function closeStaleSchedules(ids, cutoff, labFilter = {}) {
  return closeAsRejected(
    ids,
    { Completed: 0, updatedAt: { [Op.lt]: cutoff }, DeferredUntil: null },
    STALE_STATUSES,
    labFilter
  );
}

exports.closeAsRejected = closeAsRejected;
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
 * P2 reporting (read-only): counts open schedules older than `maxAgeDays`,
 * grouped by status, with a deferred count and which labs are opted out. Never
 * writes. `labId` scopes to one lab (the requester's); omit for all labs.
 */
async function getStaleBacklog({ labId = null, maxAgeDays = DEFAULTS.staleScheduleDays } = {}) {
  const days = clampDays(maxAgeDays, DEFAULTS.staleScheduleDays, 1, 365);
  const cutoff = moment().subtract(days, "days").startOf("day").toDate();
  const labFilter = labId ? specificLabFilter([Number(labId)]) : {};

  const [rows, labSettingsMap] = await Promise.all([
    model.schedule.findAll({
      attributes: ["id", "Status", "DeferredUntil"],
      raw: true,
      include: [{ model: model.family, attributes: ["AssignedLab"] }],
      where: { Completed: 0, updatedAt: { [Op.lt]: cutoff }, ...labFilter },
    }),
    getLabSettingsMap(),
  ]);

  const byStatus = {};
  const optedOutLabs = new Set();
  let deferred = 0;
  for (const r of rows) {
    byStatus[r.Status] = (byStatus[r.Status] || 0) + 1;
    if (r.DeferredUntil) deferred += 1;
    const rawLab = r["Family.AssignedLab"];
    if (rawLab != null) {
      const s = labSettingsMap.get(Number(rawLab));
      if (s && s.autoCompletion === false) optedOutLabs.add(Number(rawLab));
    }
  }

  return {
    maxAgeDays: days,
    cutoff: cutoff.toISOString(),
    totalOpen: rows.length,
    byStatus,
    deferred,
    optedOutLabs: Array.from(optedOutLabs).sort((a, b) => a - b),
  };
}

/** GET /api/schedule/staleBacklog — scoped to the requester's lab. */
exports.staleBacklog = asyncHandler(async (req, res) => {
  const userId = req.userData?.id;
  const requester = userId && await model.personnel.findByPk(userId, {
    attributes: ["FK_Lab", "Active", "Retired"],
  });
  const labId = Number(requester?.FK_Lab);
  if (!requester?.Active || requester.Retired || !Number.isSafeInteger(labId) || labId <= 0) {
    return res.status(403).json({ message: "An active lab membership is required." });
  }
  const maxAgeDays = req.query.maxAgeDays ? Number(req.query.maxAgeDays) : undefined;
  const result = await getStaleBacklog({ labId, maxAgeDays });
  res.status(200).json(result);
});

exports.getStaleBacklog = getStaleBacklog;

/**
 * Records a successful sweep. Only called after every operation completes; a
 * failed run rethrows before reaching here, leaving the marker stale.
 */
async function markRunSuccess(sweepStartedAt = new Date()) {
  const stamp = sweepStartedAt.toISOString();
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

async function sweep(sweepTime) {
  const labSettingsMap = await getLabSettingsMap();

  // Build a simple opt-out list for Op3 (no per-lab duration needed) and
  // collect P2 opt-in settings. Every P2 knob is OFF by default, so nothing new
  // closes unless a lab explicitly configured it.
  const completionOptOutIds = [];
  const p2 = { deferral: [], outreach: new Map(), ceiling: new Map() };
  for (const [labId, settings] of labSettingsMap) {
    if (settings.autoCompletion === false) {
      completionOptOutIds.push(labId);
      // Opt-out hard ceiling override: only when a lab opted out AND set a
      // ceiling (default 0/absent = opt-out stays absolute).
      const ceiling = optInDays(settings.staleCeilingDays);
      if (ceiling) {
        if (!p2.ceiling.has(ceiling)) p2.ceiling.set(ceiling, []);
        p2.ceiling.get(ceiling).push(labId);
      }
      continue;
    }
    // Expired-deferral expiry grace (default off → deferred stays protected).
    const grace = optInDays(settings.deferralGraceDays);
    if (grace) p2.deferral.push({ labId, graceDays: grace });
    // Outreach auto-close threshold (default off → Interested/Left a message
    // stay report-only).
    const outreach = optInDays(settings.outreachStaleDays);
    if (outreach) {
      if (!p2.outreach.has(outreach)) p2.outreach.set(outreach, []);
      p2.outreach.get(outreach).push(labId);
    }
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
    const cutoffDate = sweepTime.clone().subtract(days, "days").startOf("day").toDate();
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
    const cutoff = sweepTime.clone().subtract(days, "days").startOf("day").toDate();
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

  // ── P2 opt-in sweeps (each no-ops unless a lab enabled its knob) ──────────
  // Expired deferrals: close OPEN_STATUSES rows whose DeferredUntil passed by
  // more than the lab's grace, using lab-local dates in the candidate query
  // (closeAsRejected re-checks the same DeferredUntil guard under the lock).
  // Opt-out labs never reach here; they are handled by the ceiling override.
  const closeExpiredDeferrals = async (labId, graceDays) => {
    const { getEffectiveTimezone } = require("../services/timezoneService");
    const tz = await getEffectiveTimezone(labId);
    const graceCutoff = sweepTime.clone().tz(tz).subtract(graceDays, "days").format("YYYY-MM-DD");
    const labFilter = specificLabFilter([labId]);
    const schedules = await model.schedule.findAll({
      attributes: ["id"],
      raw: true,
      include: [model.family],
      where: {
        Status: { [Op.in]: OPEN_STATUSES },
        Completed: 0,
        DeferredUntil: { [Op.lt]: graceCutoff },
        ...labFilter,
      },
    });
    return closeAsRejected(
      schedules.map((s) => s.id),
      { Completed: 0, DeferredUntil: { [Op.lt]: graceCutoff } },
      OPEN_STATUSES,
      labFilter
    );
  };

  // Outreach invitations (Interested / Left a message) after inactivity.
  const closeOutreach = async (days, labFilter) => {
    const cutoff = sweepTime.clone().subtract(days, "days").startOf("day").toDate();
    const schedules = await model.schedule.findAll({
      attributes: ["id"],
      raw: true,
      include: [model.family],
      where: {
        Status: { [Op.in]: OUTREACH_STATUSES },
        Completed: 0,
        updatedAt: { [Op.lt]: cutoff },
        DeferredUntil: null,
        ...labFilter,
      },
    });
    return closeAsRejected(
      schedules.map((s) => s.id),
      { Completed: 0, updatedAt: { [Op.lt]: cutoff }, DeferredUntil: null },
      OUTREACH_STATUSES,
      labFilter
    );
  };

  // Opt-out ceiling: an opted-out lab's stale rows still close past a hard
  // ceiling it configured (opt-out otherwise stays absolute).
  const closeOptOutCeiling = async (days, labFilter) => {
    const cutoff = sweepTime.clone().subtract(days, "days").startOf("day").toDate();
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
    return closeAsRejected(
      schedules.map((s) => s.id),
      { Completed: 0, updatedAt: { [Op.lt]: cutoff }, DeferredUntil: null },
      STALE_STATUSES,
      labFilter
    );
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

    // ── P2 opt-in sweeps (each a no-op unless a lab enabled its knob) ────────
    const p2Enabled =
      p2.deferral.length > 0 || p2.outreach.size > 0 || p2.ceiling.size > 0;
    let deferralsClosed = 0;
    let outreachClosed = 0;
    let ceilingClosed = 0;
    for (const { labId, graceDays } of p2.deferral) {
      deferralsClosed += await closeExpiredDeferrals(labId, graceDays);
    }
    for (const [days, labIds] of p2.outreach) {
      outreachClosed += await closeOutreach(days, specificLabFilter(labIds));
    }
    for (const [days, labIds] of p2.ceiling) {
      ceilingClosed += await closeOptOutCeiling(days, specificLabFilter(labIds));
    }

    const { confirmedNoTime, outreach } = await countReportOnlyBacklog();

    await markRunSuccess(sweepTime.toDate());

    await log.createLog(
      "Auto Completion",
      {},
      `run complete: ${op1Completed} confirmed→Completed, ${op2Closed} stale→Rejected, ${op3Completed} rejected→Completed. Report-only backlog: ${confirmedNoTime} Confirmed without appointment time, ${outreach} Interested/Left a message.` +
        (p2Enabled
          ? ` P2 opt-in: ${deferralsClosed} expired deferrals, ${outreachClosed} outreach invitations, ${ceilingClosed} past opt-out ceiling.`
          : "")
    );

  } catch (error) {
    console.error("Auto-completion error:", error);
    // Rethrow so the cron runner records the failure in the activity log.
    throw error;
  }
}

exports.autoCompletion = asyncHandler(async (req, res) => {
  await sweep(moment());
  if (res) {
    res.status(200).json({ message: "Auto completion complete." });
  }
});

const DAILY_RUN_HOUR = 0;
const DAILY_RUN_MINUTE = 15;
exports.DAILY_CRON = `${DAILY_RUN_MINUTE} ${DAILY_RUN_HOUR} * * *`;

async function getLastRun() {
  const row = await model.systemSetting.findOne({
    where: { SettingKey: LAST_RUN_KEY },
    useMaster: true,
  });
  if (!row?.SettingValue) return null;
  const last = new Date(row.SettingValue);
  return Number.isNaN(last.getTime()) ? null : last;
}

// Sequelize 5 supports binding queries to a dedicated connection via
// transaction.connection. Using a separate session keeps the named lock
// outside the sweep's transactions and leaves the connection pool available.
async function runIfStale(timezone) {
  const { sequelize } = model;
  const manager = sequelize.connectionManager;
  const target = manager.config?.replication?.write || manager.config;
  const connection = await manager._connect(target);
  try {
    // One lock per database. The name is hashed here, not with SQL MD5(),
    // which newer MySQL releases no longer provide. GET_LOCK names are at most 64 characters.
    const database = target?.database || sequelize.config?.database || "";
    const lockName = `drdb:auto-completion:${crypto.createHash("sha256").update(database).digest("hex").slice(0, 40)}`;
    const [{ acquired }] = await sequelize.query(
      "SELECT GET_LOCK(?, 0) AS acquired",
      { type: QueryTypes.SELECT, replacements: [lockName], transaction: { connection } }
    );
    if (Number(acquired) === 0 && acquired != null) {
      return { ran: false, reason: "in-progress" };
    }
    if (Number(acquired) !== 1) {
      throw new Error("Could not acquire the auto-completion database lock.");
    }

    const last = await getLastRun();
    const now = moment.tz(timezone);
    const dueAt = now.clone().startOf("day").hour(DAILY_RUN_HOUR).minute(DAILY_RUN_MINUTE);
    if (dueAt.isAfter(now)) dueAt.subtract(1, "day");

    if (last && last.getTime() >= dueAt.valueOf() && last.getTime() <= now.valueOf()) {
      return { ran: false, reason: "recent", last };
    }

    await sweep(now);
    return { ran: true, last };
  } finally {
    // Closing the dedicated session releases its advisory lock even on failure.
    await manager._disconnect(connection);
  }
}

exports.getLastRun = getLastRun;
exports.runIfStale = runIfStale;
