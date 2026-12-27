/**
 * Scheduled Jobs (Cron)
 *
 * All cron jobs in one place. Called from server.js via registerJobs().
 * If running in a clustered environment (e.g. pm2 cluster mode),
 * only call registerJobs() on the primary worker to prevent duplicates.
 */

const cron = require("node-cron");
const model = require("../api/models/DRDB");

const ReminderController = require("../api/controllers/reminder");
const FamilyController = require("../api/controllers/family");
const ChildController = require("../api/controllers/child");
const autoCompletionController = require("../api/controllers/autoCompletion");
const personnelController = require("../api/controllers/personnel");
const rtuController = require("../api/controllers/RTU");
const AppointmentController = require("../api/controllers/appointment");
const weeklyActivityDelivery = require('../api/services/weeklyActivityDelivery');
const log = require("../api/controllers/log");
const {
  getEffectiveTimezone,
  getLabModel,
} = require("../api/services/timezoneService");

let scheduledJobPersistenceEnabled = true;
let migrationPaused = false;

function getPersonnelModel() {
  return (
    model.personnel ||
    model.Personnel ||
    model?.sequelize?.models?.Personnel ||
    model?.sequelize?.models?.personnel ||
    null
  );
}

function getScheduledJobSettingModel() {
  return (
    model.scheduledJobSetting ||
    model.ScheduledJobSetting ||
    model?.sequelize?.models?.ScheduledJobSetting ||
    model?.sequelize?.models?.scheduledJobSetting ||
    null
  );
}

const { isHolidayMode } = require("../api/services/holidayMode");
const RESEARCHER_REMINDER_IDS = new Set([
  "experimenter-reminders",
  "auto-completion-prompt",
  "auto-rejection-prompt",
  "availability-resume-prompt",
]);
const EDITABLE_JOB_IDS = new Set(["family-reminders", ...RESEARCHER_REMINDER_IDS]);
const LAB_SCOPED_JOB_IDS = new Set([...EDITABLE_JOB_IDS, 'weekly-activity-report']);
const WEEKLY_ACTIVITY_CRON = '0 5 * * 1';

const jobRuntimeConfig = new Map();
const jobHandles = new Map();

function to12HourTime(hour, minute) {
  const normalizedHour = Number(hour);
  const normalizedMinute = Number(minute);
  const period = normalizedHour >= 12 ? "PM" : "AM";
  const displayHour = normalizedHour % 12 === 0 ? 12 : normalizedHour % 12;
  const displayMinute = String(normalizedMinute).padStart(2, "0");

  return `${displayHour}:${displayMinute} ${period}`;
}

function toHumanSchedule(cronExpression) {
  const parts = cronExpression.split(" ");

  // Supports the common "minute hour * * *" pattern used in this codebase.
  if (parts.length === 5 && parts[2] === "*" && parts[3] === "*" && parts[4] === "*") {
    return `Every day at ${to12HourTime(parts[1], parts[0])}`;
  }

  return "Custom schedule";
}

const SCHEDULED_JOBS = [
  {
    id: "schedule-email-recovery",
    name: "Schedule email recovery",
    description: "Checks Sent mail for unresolved schedule deliveries and missing message references. Never sends email.",
    cron: "*/15 * * * *",
    task: () => require("../api/services/scheduleEmailService").reconcileDeliveries(),
  },
  {
    id: "family-email-replies",
    name: "Family email replies",
    description: "Checks the enabled pilot labs for replies to tracked appointment emails.",
    cron: "*/5 * * * *",
    task: () => require("../api/services/familyEmailTracking").syncEnabledLabs(),
  },
  {
    id: "sms-sync",
    name: "Text message synchronization",
    description: "Checks Twilio for missed replies, opt-outs and delivery results. Never sends texts, and runs while sending is off.",
    cron: "*/5 * * * *",
    task: () => require("../api/services/sms/reconcile").syncAll(),
  },
  {
    id: "schedule-time-offers",
    name: "Offered times responses",
    description: "Checks Google Forms for family responses to offered appointment times, closes finished forms, and notifies recruiters.",
    cron: "*/5 * * * *",
    task: () => require("../api/services/scheduleTimeOfferService").pollAll(),
  },
  {
    id: 'weekly-activity-report',
    name: 'Weekly Lab Activity Report',
    description: 'Sends enabled lab activity reports.',
    cron: WEEKLY_ACTIVITY_CRON,
    task: (labId) => weeklyActivityDelivery.runLab(labId),
  },
  // ─── Reminder Emails ────────────────────────────────────────────
  {
    id: "family-reminders",
    name: "Family Reminders",
    description: "Sends reminders to participating families by email, text or WhatsApp.",
    cron: "0 17 * * *",
    task: (labId) => ReminderController.reminderEmail({ labId }),
  },
  {
    id: "reminder-follow-up",
    name: "Reminder Follow-up",
    description: "Finishes reminder deliveries that were interrupted or went undelivered, including fallbacks. Never sends a second primary reminder.",
    cron: "*/5 * * * *",
    task: () => require("../api/services/communication/reminderDelivery").reminderFollowUp(),
  },
  {
    id: "experimenter-reminders",
    name: "Experimenter Reminders",
    description: "Sends reminder emails to assigned experimenters.",
    cron: "0 16 * * *",
    task: (labId) => ReminderController.reminderEmailforExperimenters({ labId }),
  },

  // ─── Auto Status Updates ────────────────────────────────────────
  {
    id: "auto-completion-prompt",
    name: "Auto Completion Prompt",
    description: "Reminds staff to confirm recently completed appointments.",
    cron: "30 9 * * *",
    task: (labId) => ReminderController.autoCompletionReminder({ labId }),
  },
  {
    id: "auto-rejection-prompt",
    name: "Auto Rejection Prompt",
    description: "Prompts follow-up on stale appointments that may need rejection.",
    cron: "35 9 * * *",
    task: (labId) => ReminderController.autoRejectionReminder({ labId }),
  },
  {
    id: "availability-resume-prompt",
    name: "Deferred Follow-ups",
    description: "Reminds researchers daily about due deferred follow-ups.",
    cron: "40 9 * * *",
    task: (labId) => ReminderController.availabilityResumeReminder({ labId }),
  },

  // ─── Nightly Maintenance ────────────────────────────────────────
  {
    id: "update-child-ages",
    name: "Update Child Ages",
    description: "Recalculates child ages based on date of birth.",
    cron: "5 0 * * *",
    task: () => ChildController.updateAge(),
  },
  {
    id: "past-appt-completion",
    name: "Past Appt Completion",
    description: "Marks old appointments as completed or rejected when needed.",
    cron: autoCompletionController.DAILY_CRON,
    task: (timezone) => autoCompletionController.runIfStale(timezone),
  },
  {
    id: "reset-rtu-counters",
    name: "Reset RTU Counters",
    description: "Resets RTU counters for the next operational cycle.",
    cron: "35 0 * * *",
    task: () => rtuController.reset(),
  },
  {
    id: "training-maintenance",
    name: "Training maintenance",
    description: "Process practice responses and remove expired training workspaces.",
    cron: "*/10 * * * *",
    task: () => require("../api/services/training/workspace").sweep(),
  },
  {
    id: "release-old-families",
    name: "Release Old Families",
    description: "Releases families that are no longer actively followed.",
    cron: "0 6 * * *",
    task: () => FamilyController.releaseFamilyNew(),
  },
  {
    id: "auto-retire-personnel",
    name: "Auto Retire Personnel",
    description: "Retires personnel who have not logged in for a long time (default 180 days, override with PERSONNEL_AUTO_RETIRE_INACTIVE_DAYS). PIs and Admins are never retired.",
    cron: "30 1 * * *",
    task: () => personnelController.autoRetireInactive(),
  },

  // ─── Study Summaries ────────────────────────────────────────────
  {
    id: "update-study-summaries",
    name: "Update Study Summaries",
    description: "Refreshes monthly and weekly study summary metrics.",
    cron: "46 22 * * *",
    // Run both even if one fails; report the first failure.
    task: async () => {
      const results = await Promise.allSettled([
        AppointmentController.monthYearN(),
        AppointmentController.monthYearWeekN(),
      ]);
      const failed = results.find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
    },
  }
];

function getScopedRuntimeKey(jobId, labId) {
  if (LAB_SCOPED_JOB_IDS.has(jobId)) {
    return `lab:${labId}:${jobId}`;
  }
  return `global:${jobId}`;
}

function getScopedHandleKey(jobId, labId) {
  if (LAB_SCOPED_JOB_IDS.has(jobId)) {
    return `lab:${labId}:${jobId}`;
  }
  return `global:${jobId}`;
}

function getDefaultRuntime(job) {
  return { cron: job.cron, enabled: true };
}

function getRuntimeForJob(job, labId) {
  const key = getScopedRuntimeKey(job.id, labId);
  return jobRuntimeConfig.get(key) || getDefaultRuntime(job);
}

function upsertRuntimeForJob(job, labId, nextConfig) {
  const key = getScopedRuntimeKey(job.id, labId);
  jobRuntimeConfig.set(key, nextConfig);
}

async function loadPersistedRuntimeConfigs(labIds) {
  const scheduledJobSettingModel = getScheduledJobSettingModel();

  if (!scheduledJobPersistenceEnabled || !scheduledJobSettingModel) {
    console.warn("[Jobs] ScheduledJobSetting model is unavailable; using default runtimes.");
    return;
  }

  let rows = [];
  try {
    await scheduledJobSettingModel.sync();
    rows = await scheduledJobSettingModel.findAll({
      attributes: ["FK_Lab", "JobId", "CronExpression", "Enabled"],
    });
  } catch (error) {
    scheduledJobPersistenceEnabled = false;
    console.warn(
      `[Jobs] Scheduled job persistence is disabled (${error.message}); using default runtimes.`
    );
    return;
  }

  rows.forEach((row) => {
    if (!EDITABLE_JOB_IDS.has(row.JobId)) return;
    if (!labIds.has(row.FK_Lab)) return;

    const job = findJobById(row.JobId);
    if (!job) return;

    const cronExpression =
      typeof row.CronExpression === "string" && cron.validate(row.CronExpression)
        ? row.CronExpression
        : job.cron;

    upsertRuntimeForJob(job, row.FK_Lab, {
      cron: cronExpression,
      enabled: Boolean(row.Enabled),
    });
  });
}

async function persistRuntimeForJob(job, labId, runtimeConfig) {
  const scheduledJobSettingModel = getScheduledJobSettingModel();

  if (!scheduledJobPersistenceEnabled || !scheduledJobSettingModel) {
    // Backward compatibility during phased deploys where this model/table is not present yet.
    return;
  }

  try {
    const existing = await scheduledJobSettingModel.findOne({
      where: {
        FK_Lab: labId,
        JobId: job.id,
      },
    });

    if (!existing) {
      await scheduledJobSettingModel.create({
        FK_Lab: labId,
        JobId: job.id,
        CronExpression: runtimeConfig.cron,
        Enabled: runtimeConfig.enabled,
      });
      return;
    }

    await scheduledJobSettingModel.update(
      {
        CronExpression: runtimeConfig.cron,
        Enabled: runtimeConfig.enabled,
      },
      {
        where: {
          FK_Lab: labId,
          JobId: job.id,
        },
      }
    );
  } catch (error) {
    scheduledJobPersistenceEnabled = false;
    console.warn(
      `[Jobs] Scheduled job persistence write failed (${error.message}); switching to in-memory runtime only.`
    );
  }
}

async function listScheduledJobs(labId) {
  return Promise.all(
    SCHEDULED_JOBS.filter(job => job.id !== 'weekly-activity-report').map(async (job) => {
      const runtime = getRuntimeForJob(job, labId);
      const timezone = await getEffectiveTimezone(labId);

      return {
        id: job.id,
        name: job.name,
        description: job.description,
        editable: EDITABLE_JOB_IDS.has(job.id),
        scope: EDITABLE_JOB_IDS.has(job.id) ? "lab" : "global",
        researcherReminder: RESEARCHER_REMINDER_IDS.has(job.id),
        enabled: runtime.enabled,
        schedule: toHumanSchedule(runtime.cron),
        cron: runtime.cron,
        timezone: timezone,
      };
    })
  );
}

function findJobById(jobId) {
  return SCHEDULED_JOBS.find((job) => job.id === jobId);
}

function unscheduleJob(jobId, labId) {
  const key = getScopedHandleKey(jobId, labId);
  const handle = jobHandles.get(key);
  if (!handle) return;

  // node-cron task APIs vary by version; stop is always available, destroy is optional.
  if (typeof handle.stop === "function") {
    handle.stop();
  }
  if (typeof handle.destroy === "function") {
    handle.destroy();
  }
  jobHandles.delete(key);
}

/**
 * Runs one cron task. A failure is printed to the console and also recorded
 * in the automatic activity log (api/logs/AutoLogs), so it outlives
 * process logs. Never throws.
 */
async function runJobTask(jobName, scopeText, executeTask) {
  console.log(`${new Date().toLocaleString()}: [CRON] Executing ${jobName}${scopeText}.`);
  try {
    await executeTask();
  } catch (error) {
    console.error(`[CRON] Error executing ${jobName}:`, error);
    try {
      await log.createLog(
        "Scheduled Job Failed",
        {},
        `${jobName}${scopeText} failed: ${error && error.message ? error.message : String(error)}`
      );
    } catch (logError) {
      console.error(`[CRON] Could not record failure of ${jobName}:`, logError);
    }
  }
}

async function scheduleJob(job, labId) {
  const runtime = getRuntimeForJob(job, labId);
  if (!runtime.enabled) return;

  const timezone = job.timezone || await getEffectiveTimezone(labId);
  const handleKey = getScopedHandleKey(job.id, labId);

  const executeTask = LAB_SCOPED_JOB_IDS.has(job.id)
    ? async () => {
        if (RESEARCHER_REMINDER_IDS.has(job.id) && await isHolidayMode(labId)) {
          console.log(`[Jobs] Holiday mode skipped ${job.id} for lab ${labId}.`);
          return;
        }
        return job.task(labId);
      }
    : () => job.task(timezone);

  const scopeText = LAB_SCOPED_JOB_IDS.has(job.id) ? ` (Lab ${labId})` : "";
  const handle = cron.schedule(
    runtime.cron,
    () => runJobTask(job.name, scopeText, executeTask),
    { scheduled: true, timezone: timezone }
  );

  jobHandles.set(handleKey, handle);
}

function ensureRuntimeInitialized(job, labId) {
  const key = getScopedRuntimeKey(job.id, labId);
  if (!jobRuntimeConfig.has(key)) {
    jobRuntimeConfig.set(key, getDefaultRuntime(job));
  }
}

async function updateScheduledJob(jobId, updates = {}, labId) {
  const job = findJobById(jobId);
  if (!job) {
    throw new Error("Job not found");
  }
  if (!EDITABLE_JOB_IDS.has(job.id)) {
    throw new Error("Job is not editable");
  }

  if (!labId) {
    throw new Error("Lab ID is required");
  }

  const nextConfig = {
    ...getRuntimeForJob(job, labId),
  };

  if (Object.prototype.hasOwnProperty.call(updates, "cron")) {
    if (typeof updates.cron !== "string" || !cron.validate(updates.cron)) {
      throw new Error("Invalid cron expression");
    }
    nextConfig.cron = updates.cron;
  }

  if (Object.prototype.hasOwnProperty.call(updates, "enabled")) {
    nextConfig.enabled = Boolean(updates.enabled);
  }

  await persistRuntimeForJob(job, labId, nextConfig);
  upsertRuntimeForJob(job, labId, nextConfig);
  unscheduleJob(job.id, labId);
  // ensureRuntimeInitialized is a no-op here since we just upserted,
  // but handles the case where this lab was created after server startup
  // and has no handle yet — scheduleJob will create one.
  await scheduleJob(job, labId);

  const jobs = await listScheduledJobs(labId);
  return jobs.find((scheduledJob) => scheduledJob.id === job.id);
}

async function reloadLabJobs(labId) {
  if (!labId) return;

  console.log(`[Jobs] Reloading all tasks for Lab ${labId}...`);
  SCHEDULED_JOBS.forEach((job) => {
    if (LAB_SCOPED_JOB_IDS.has(job.id)) {
      unscheduleJob(job.id, labId);
    }
  });

  const promises = SCHEDULED_JOBS.map((job) => {
    if (LAB_SCOPED_JOB_IDS.has(job.id)) {
      ensureRuntimeInitialized(job, labId);
      return scheduleJob(job, labId);
    }
    return Promise.resolve();
  });

  await Promise.all(promises);
  console.log(`[Jobs] Lab ${labId} tasks reloaded.`);
}

async function reloadAllJobs() {
  console.log("[Jobs] Reloading all system and lab tasks...");
  const labHandles = Array.from(jobHandles.keys());
  labHandles.forEach((key) => {
    const handle = jobHandles.get(key);
    if (handle) {
      if (typeof handle.stop === "function") handle.stop();
      if (typeof handle.destroy === "function") handle.destroy();
    }
  });
  jobHandles.clear();

  await registerJobs();
}

async function pauseJobsForMigration() {
  migrationPaused = true;
  Array.from(jobHandles.values()).forEach((handle) => {
    if (typeof handle.stop === "function") handle.stop();
    if (typeof handle.destroy === "function") handle.destroy();
  });
  jobHandles.clear();
}

async function resumeJobsAfterMigration() {
  migrationPaused = false;
  await reloadAllJobs();
}

async function registerJobs() {
  if (migrationPaused) return;
  const generalTimezone = await getEffectiveTimezone();
  console.log(`[Jobs] Registering ${SCHEDULED_JOBS.length} scheduled tasks (Default Timezone: ${generalTimezone})...`);

  const labModel = getLabModel();
  const personnelModel = getPersonnelModel();
  let labs = [];

  if (labModel) {
    labs = await labModel.findAll({ attributes: ["id"] });
  } else if (personnelModel) {
    console.warn("[Jobs] Lab model unavailable; deriving lab IDs from Personnel records.");
    const personnelRows = await personnelModel.findAll({ attributes: ["FK_Lab"] });
    const uniqueLabIds = [...new Set(personnelRows.map((row) => Number(row.FK_Lab)).filter(Boolean))];
    labs = uniqueLabIds.map((id) => ({ id }));
  } else {
    console.warn("[Jobs] Lab model unavailable; lab-scoped jobs will not be pre-scheduled at startup.");
  }

  const labIds = new Set(labs.map((lab) => Number(lab.id)));
  await loadPersistedRuntimeConfigs(labIds);

  await Promise.all(
    SCHEDULED_JOBS.map(async (job) => {
      if (LAB_SCOPED_JOB_IDS.has(job.id)) {
        for (const lab of labs) {
          ensureRuntimeInitialized(job, lab.id);
          await scheduleJob(job, lab.id);
        }
      } else {
        ensureRuntimeInitialized(job);
        await scheduleJob(job);
      }
    })
  );

  console.log("[Jobs] All scheduled tasks registered.");
}

/**
 * P1 boot-time self-heal. Runs the auto-completion sweep once if the last
 * successful run is stale (e.g. the server was down across the nightly
 * 0:15 run). Shares the runIfStale guard with the cron, so a recent run is a
 * no-op. runJobTask never throws; a failure is recorded in the activity log.
 * Called from server.js after registerJobs(), not from registerJobs() itself,
 * so reloading jobs (e.g. resumeJobsAfterMigration) does not re-trigger it.
 */
async function runStartupCatchUp() {
  if (migrationPaused) return;
  await runJobTask("Past Appt Completion", " (startup catch-up)", async () =>
    autoCompletionController.runIfStale(await getEffectiveTimezone())
  );
}

module.exports = {
  WEEKLY_ACTIVITY_CRON,
  registerJobs,
  runStartupCatchUp,
  runJobTask,
  listScheduledJobs,
  updateScheduledJob,
  reloadLabJobs,
  reloadAllJobs,
  pauseJobsForMigration,
  resumeJobsAfterMigration,
  getEffectiveTimezone,
};
