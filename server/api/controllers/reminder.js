const { countLabel } = require("../utils/plural");
const { OPEN_STATUSES } = require("../utils/deferredFollowUp");
const momentTz = require("moment-timezone");
const { Op } = require("sequelize");
/**
 * Reminder Controller
 *
 * Thin orchestration layer that wires together:
 * - reminderService.js (data queries)
 * - reminderTemplates.js (email HTML construction)
 * - emailUtil.js (email sending)
 */

const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");
const log = require("../controllers/log");
const { sendLabEmail, sendAdminEmail, getLabOAuth2Client } = require("../utils/emailUtil");
const scheduleEmail = require("../services/scheduleEmailService");
const { openingForFamilyReminder, openingForExperimenter } = require("../services/emailOpeningService");
const {
  buildFamilyReminderBody,
  buildManualReminderBody,
  buildCompletionReminderBody,
  buildRejectionReminderBody,
  buildAvailabilityResumeBody,
  buildExperimenterReminderBody,
} = require("../utils/reminderTemplates");
const {
  getCompletionReminderData,
  getRejectionReminderData,
  getAvailabilityResumeData,
  getFamilyReminderSchedules,
  getExperimenterReminderData,
} = require("../services/reminderService");
const { getEffectiveTimezone } = require("../services/timezoneService");

function handleReminderError(logLabel, error, res) {
  console.error(logLabel, error);

  if (res && typeof res.status === "function" && !res.headersSent) {
    return res.status(500).json({ error: error.message });
  }

  throw error;
}

function resolveLabId(context) {
  if (context === null || context === undefined) return null;

  if (typeof context === "number" || typeof context === "string") {
    const parsed = Number(context);
    return Number.isInteger(parsed) ? parsed : null;
  }

  const parsed = Number(
    context.labId ?? context.query?.labId ?? context.body?.labId
  );

  return Number.isInteger(parsed) ? parsed : null;
}

// ─── Auto-completion reminder ──────────────────────────────────────
// Sends to experimenters asking them to confirm yesterday's study completions.
exports.autoCompletionReminder = asyncHandler(async (req, res) => {
  try {
    const labId = resolveLabId(req);
    const { autoCompletionList, schedules, primaryExperimenters } =
      await getCompletionReminderData(labId);

    for (const reminder of autoCompletionList) {
      const timeZone = await getEffectiveTimezone(reminder.scheduleList[0].LabID);
      const htmlBody = buildCompletionReminderBody(
        reminder.experimenterName,
        reminder.scheduleList,
        timeZone
      );

      const oAuth2Client = getLabOAuth2Client(reminder.scheduleList[0].LabID);

      await sendLabEmail(oAuth2Client, {
        from: `${reminder.scheduleList[0].LabName}<${reminder.scheduleList[0].LabEmail}>`,
        to: `${reminder.experimenterName}<${reminder.experimenterEmail}>`,
        subject: "Study confirmation reminder",
        htmlBody,
        lab: { id: reminder.scheduleList[0].LabID, LabName: reminder.scheduleList[0].LabName, Email: reminder.scheduleList[0].LabEmail },
        layout: { wide: true, category: "Staff reminder" },
        labelNames: ["Reminder-email"],
      });

      await log.createLog(
        "AutoCompletion reminder sent",
        { Name: "", Email: "", LabName: reminder.scheduleList[0].LabName },
        "Reminder email (study completion) is sent to " +
          reminder.experimenterName
      );
    }

    if (res) {
      res.status(200).send({
        info: "reminder email sent!",
        autoCompletionList,
        schedules,
        primaryExperimenters,
      });
    }
  } catch (error) {
    return handleReminderError("Reminder email error:", error, res);
  }
});

// ─── Auto-rejection/follow-up reminder ─────────────────────────────
// Sends to researchers about unresolved tentative/rescheduling/no-show appointments.
exports.autoRejectionReminder = asyncHandler(async (req, res) => {
  try {
    const labId = resolveLabId(req);
    const { autoRejectionList, schedules, contactResearchers } =
      await getRejectionReminderData(labId);

    for (const reminder of autoRejectionList) {
      const timeZone = await getEffectiveTimezone(reminder.scheduleList[0].LabID);
      const htmlBody = buildRejectionReminderBody(
        reminder.researcherName,
        reminder.scheduleList,
        timeZone
      );

      const oAuth2Client = getLabOAuth2Client(reminder.scheduleList[0].LabID);

      await sendLabEmail(oAuth2Client, {
        from: `${reminder.scheduleList[0].LabName}<${reminder.scheduleList[0].LabEmail}>`,
        to: `${reminder.researcherName}<${reminder.researcherEmail}>`,
        subject: "Study follow-up reminder",
        htmlBody,
        lab: { id: reminder.scheduleList[0].LabID, LabName: reminder.scheduleList[0].LabName, Email: reminder.scheduleList[0].LabEmail },
        layout: { wide: true, category: "Staff reminder" },
        labelNames: ["Reminder-email"],
      });

      await log.createLog(
        "AutoRejection reminder sent",
        { Name: "", Email: "", LabName: reminder.scheduleList[0].LabName },
        "Reminder email (study rejection) is sent to " +
          reminder.researcherName
      );
    }

    if (res) {
      res.status(200).send({
        info: "autoRejection reminder email sent!",
        autoRejectionList,
        schedules,
        contactResearchers,
      });
    }
  } catch (error) {
    return handleReminderError("Auto-rejection reminder error:", error, res);
  }
});

// Daily staff digest for open follow-ups whose contact date has arrived.
exports.availabilityResumeReminder = async ({ labId }) => {
  const lab = await model.lab.findByPk(labId, { attributes: ["id", "LabName", "Email"] });
  if (!lab) throw new Error("Lab not found.");
  const localNow = momentTz.tz(await getEffectiveTimezone(labId));
  const today = localNow.format("YYYY-MM-DD");
  const dayStart = localNow.startOf("day").toDate();
  const reminders = await getAvailabilityResumeData(labId, today, dayStart);
  if (!reminders.length) return;

  const oAuth2Client = getLabOAuth2Client(labId);
  const errors = [];
  for (const { researcher, schedules } of reminders) {
    try {
      const sent = await model.sequelize.transaction(async (transaction) => {
        // Serialize deliveries for this researcher even when overlapping runs see different schedules.
        // Unowned deferrals (researcher left the lab or has no email) go to the lab account.
        const recipient = researcher
          ? await model.personnel.findOne({
            where: { id: researcher.id, FK_Lab: labId, Active: true, Retired: false },
            attributes: ["id", "Name", "Email"],
            lock: true,
            transaction,
          })
          : await model.lab.findByPk(labId, { attributes: ["id", "LabName", "Email"], lock: true, transaction })
            .then((row) => row && { id: null, Name: row.LabName, Email: row.Email });
        if (!recipient?.Email) return 0;
        const settingKey = `DeferredFollowUpDigest_${labId}_${researcher ? recipient.id : "lab"}`;
        const delivery = await model.systemSetting.findOne({
          where: { SettingKey: settingKey }, lock: true, transaction,
        });
        if (delivery?.SettingValue === today) return 0;

        const pending = await model.schedule.findAll({
          attributes: ["id", "DeferredUntil", "DeferredNote", "ScheduledBy"],
          where: {
            id: { [Op.in]: schedules.map(({ id }) => id) },
            Status: { [Op.in]: OPEN_STATUSES },
            Completed: false,
            ...(researcher ? { ScheduledBy: researcher.id } : {}),
            DeferredUntil: { [Op.lte]: today },
            AvailabilityPromptedAt: { [Op.or]: [null, { [Op.lt]: dayStart }] },
          },
          include: [{
            model: model.family,
            attributes: [],
            where: {
              TrainingSet: false,
              NoMoreContact: false,
              [Op.or]: [{ NextContactDate: null }, { NextContactDate: { [Op.lte]: today } }],
            },
          }],
          order: [["id", "ASC"]],
          lock: true,
          transaction,
        });
        const byId = new Map(pending.map((schedule) => [schedule.id, schedule]));
        const current = schedules.filter((schedule) => {
          const row = byId.get(schedule.id);
          return row && row.DeferredUntil === schedule.DeferredUntil && row.DeferredNote === schedule.DeferredNote &&
            (researcher || row.ScheduledBy === schedule.ScheduledBy);
        });
        if (!current.length) return 0;

        await sendLabEmail(oAuth2Client, {
          from: `${lab.LabName}<${lab.Email}>`,
          to: `${recipient.Name}<${recipient.Email}>`,
          subject: "Deferred follow-ups due",
          htmlBody: buildAvailabilityResumeBody(recipient.Name, current),
          lab,
          layout: { wide: true, category: "Staff reminder" },
        });
        await model.schedule.update(
          { AvailabilityPromptedAt: new Date() },
          { where: { id: current.map(({ id }) => id) }, silent: true, transaction }
        );
        if (delivery) {
          await delivery.update({ SettingValue: today }, { transaction });
        } else {
          await model.systemSetting.create({ SettingKey: settingKey, SettingValue: today }, { transaction });
        }
        return current.length;
      });

      if (sent) {
        await log.createLog(
          "Deferred follow-up digest sent",
          { LabName: lab.LabName },
          `Deferred follow-up digest sent to ${researcher ? researcher.Name : "the lab account"} for ${countLabel(sent, "schedule")}.`
        );
      }
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, `${countLabel(errors.length, "availability digest")} failed for lab ${labId}.`);
};

// ─── Family reminder ───────────────────────────────────────────────
// Sends to parents the day before a confirmed study appointment.
exports.reminderEmail = asyncHandler(async (req, res) => {
  try {
    const labId = resolveLabId(req);
    const schedules = await getFamilyReminderSchedules(labId);

    for (const schedule of schedules) {
      const labels = ["Reminder-email"];
      const timeZone = await getEffectiveTimezone(
        schedule.Appointments[0].Study.Lab.id
      );

      for (const appointment of schedule.Appointments) {
        labels.push(appointment.Study.dataValues.StudyName);
      }

      if (schedule.Appointments.some(a => a.Child && Number(a.Child.FK_Family) !== Number(schedule.FK_Family))) {
        console.warn("Family reminder skipped due to a child ownership mismatch for schedule", schedule.id);
        continue;
      }
      if (schedule.Appointments.some(a => a.Study.ReminderTemplate)) {
        if (!!schedule.Family.Email) {
          // Family has email — send directly from the lab account
          const oAuth2Client = getLabOAuth2Client(
            schedule.Appointments[0].Study.Lab.id
          );

          const delivery = {};
          try {
            const opening = await openingForFamilyReminder(schedule, timeZone, delivery);
            const emailContent = buildFamilyReminderBody(schedule, timeZone, { opening });

            // The reminder was built from this booking. Skip it if the booking changed since.
            const reminderLab = schedule.Appointments[0].Study.Lab;
            const context = await scheduleEmail.automatedContext({
              labId: reminderLab.id, scheduleId: schedule.id, expectedTime: schedule.AppointmentTime, expectedGeneration: schedule.BookingGeneration,
              presentation: emailContent.presentation,
              appointmentIds: schedule.Appointments.map(appointment => appointment.id),
            });
            if (!context) {
              console.warn("Family reminder skipped: the booking changed for schedule", schedule.id);
              continue;
            }

            try {
              await sendLabEmail(oAuth2Client, {
                afterAccept: opening ? delivery.reservation?.afterAccept : undefined,
                to: emailContent.to,
                from: emailContent.from,
                subject: emailContent.subject,
                htmlBody: emailContent.body,
                lab: schedule.Appointments[0].Study.Lab,
                labelNames: labels,
                tracking: {
                  appointmentIds: schedule.Appointments.map(appointment => appointment.id),
                  reminderTime: schedule.AppointmentTime, bookingGeneration: schedule.BookingGeneration,
                },
                // Joins the booking's appointment conversation, or starts it if confirmation went elsewhere.
                conversation: scheduleEmail.conversationFor({ context, to: emailContent.to, subject: emailContent.subject, adoptSubject: true }),
              });
            } catch (error) {
              if (["REMINDER_PENDING_VERIFICATION", "EMAIL_ACCEPTANCE_UNCERTAIN", "CONVERSATION_BUSY", "PREVIEW_STALE", "VISIT_NOT_CONFIRMED", "FAMILY_MISMATCH", "APPOINTMENT_MISMATCH"].includes(error.code)) {
                console.warn("Family reminder awaiting verification for schedule", schedule.id);
                continue;
              }
              throw error;
            }
          } finally {
            await delivery.reservation?.release().catch(() => console.warn("Opening reservation will expire automatically"));
          }

          // Bookkeeping write: silent so sending a reminder does not bump
          // updatedAt and reset the auto-completion inactivity window
          // (see docs/auto-completion-orphans-plan.md, C3).
          await model.schedule.update(
            { Reminded: 1 },
            { where: { id: schedule.id, BookingGeneration: schedule.BookingGeneration,
              AppointmentTime: schedule.AppointmentTime, Status: "Confirmed", Completed: 0 }, silent: true }
          );

          await log.createLog(
            "Auto reminder sent",
            {
              Name: "",
              Email: "",
              LabName: schedule.Appointments[0].Study.Lab.LabName,
            },
            "Reminder email is sent to " + schedule.Family.Email
          );
        } else {
          // Family has no email — send a manual reminder to the lab
          var emailContent = buildManualReminderBody(schedule, timeZone);

          await sendAdminEmail({
            to: emailContent.to,
            subject: emailContent.subject,
            htmlBody: emailContent.body,
            lab: schedule.Appointments[0].Study.Lab,
            layout: { category: "Staff reminder", reason: "Please contact this family by phone to remind them about their appointment." },
          });

          await log.createLog(
            "Manual reminder",
            {
              Name: "",
              Email: "",
              LabName: schedule.Appointments[0].Study.Lab.LabName,
            },
            "An email about reminding participants for tomorrow's study is sent to " +
              schedule.Appointments[0].Study.Lab.Email
          );
        }
      }
    }

    if (res) {
      res.status(200).send({ info: "reminder email sent!", count: schedules.length });
    }
  } catch (error) {
    return handleReminderError("Family reminder error:", error, res);
  }
});

// ─── Experimenter reminder ─────────────────────────────────────────
// Sends to each experimenter with a summary of their studies tomorrow.
exports.reminderEmailforExperimenters = asyncHandler(async (req, res) => {
  try {
    const labId = resolveLabId(req);
    const experimenters = await getExperimenterReminderData(labId);

    for (const experimenter of experimenters) {
      const timeZone = await getEffectiveTimezone(experimenter.Lab.id);
      const htmlBody = buildExperimenterReminderBody(experimenter, timeZone, {
        opening: await openingForExperimenter(experimenter, timeZone),
      });

      const oAuth2Client = getLabOAuth2Client(experimenter.Lab.id);

      await sendLabEmail(oAuth2Client, {
        from: `${experimenter.Lab.LabName}<${experimenter.Lab.Email}>`,
        to: `${experimenter.Name}<${experimenter.Email}>`,
        subject: "Reminder for upcoming studies",
        htmlBody,
        lab: experimenter.Lab,
        layout: { wide: true, category: "Staff reminder" },
        labelNames: ["Reminder-email"],
      });

      await log.createLog(
        "Auto experimenterReminder sent",
        { Name: "", Email: "", LabName: experimenter.Lab.LabName },
        "Reminder email (experimenter) is sent to " + experimenter.Name
      );
    }

    if (res) {
      res.status(200).send({
        info: "experimenter reminder email sent!",
        count: experimenters.length,
      });
    }
  } catch (error) {
    return handleReminderError("Experimenter reminder error:", error, res);
  }
});
