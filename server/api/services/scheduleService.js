const { OPEN_STATUSES } = require("../utils/deferredFollowUp");
const model = require("../models/DRDB");
const { Op } = require("sequelize");
const Sequelize = require("sequelize");
const moment = require("moment");
const calendarService = require("./googleCalendarService");
const { normalizeAppointmentTime } = require("../utils/dateTime");
const reengagement = require("./reengagementService");
const { assertFamilyAvailable, releaseFamilyLock } = require("../utils/familyLock");

/**
 * Standardized Include Block for Schedule Queries
 * Extracted from the old controller to ensure consistent data shaping.
 */
function normalizePagination(options = {}) {
  if (options.disablePagination) {
    return {};
  }

  const requestedLimit = Number.parseInt(options.limit, 10);
  const requestedOffset = Number.parseInt(options.offset, 10);

  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0
    ? Math.min(requestedLimit, 200)
    : 100;
  const offset = Number.isInteger(requestedOffset) && requestedOffset >= 0
    ? requestedOffset
    : 0;

  return { limit, offset };
}

function buildScheduleSearchInclude(labId) {
  const history = {
    model: model.appointment, separate: true, attributes: ["FK_Study", "FK_Schedule"],
    include: [
      { model: model.schedule, attributes: ["Status", "Completed"] },
      ...(labId ? [{ model: model.study, required: true, attributes: [], where: { FK_Lab: labId } }] : []),
    ],
  };
  return [
    {
      model: model.appointment,
      separate: false,
      include: [
        {
          model: model.child,
          attributes: ["id", "Name", "DoB", "Age", "Sex", "FK_Family", "IdWithinFamily"],
          include: [
            { ...history },
            { model: model.family, attributes: ["AutismHistory"] },
          ],
        },
        {
          model: model.study,
          include: [
            { model: model.lab, attributes: ["id", "LabName", "PI"] },
          ],
        },
        {
          model: model.personnel,
          as: "PrimaryExperimenter",
          through: { model: model.experimenterAssignment },
          attributes: ["id", "Name", "Email", "Phone", "Calendar", "ZoomLink", "Initial"],
        },
        {
          model: model.personnel,
          as: "SecondaryExperimenter",
          through: { model: model.experimenterAssignment_2nd },
          attributes: ["id", "Name", "Email", "Calendar", "ZoomLink", "Initial"],
        },
      ],
    },
    {
      model: model.family,
      include: [
        {
          model: model.child,
          separate: true,
          include: [
            { ...history },
            { model: model.family, attributes: ["AutismHistory"] },
          ],
        },
      ],
    },
    {
      model: model.personnel,
      attributes: ["id", "Name", "Initial", "Email"],
    },
  ];
}

exports.findScheduleForLab = async (id, labId) => {
  const schedule = await model.schedule.findOne({
    where: { id },
    include: buildScheduleSearchInclude(labId),
  });
  if (!schedule?.Family || schedule.Family.TrainingSet || !schedule.Appointments?.length ||
      schedule.Appointments.some(row => Number(row.Study?.FK_Lab) !== labId)) return null;
  return schedule;
};

function buildScheduleCountInclude() {
  return [
    {
      model: model.appointment,
      attributes: [],
      required: false,
      include: [
        {
          model: model.study,
          attributes: [],
          required: false,
        },
      ],
    },
    {
      model: model.family,
      attributes: [],
      required: true,
    },
  ];
}

async function countSchedules(queryString) {
  return model.schedule.count({
    where: queryString,
    include: buildScheduleCountInclude(),
    distinct: true,
    col: "id",
    subQuery: false,
  });
}

async function searchSchedules(queryString, options = {}) {
  const pagination = normalizePagination(options);

  return await model.schedule.findAll({
    where: queryString,
    include: buildScheduleSearchInclude(),
    order: [[Sequelize.fn('RAND')]],
    subQuery: false,
    ...pagination,
  });
}

exports.searchSchedules = searchSchedules;

async function searchSchedulesWithPagination(queryString, options = {}) {
  const schedules = await searchSchedules(queryString, options);

  if (options.disablePagination) {
    return { schedules, pagination: null };
  }

  const { limit, offset } = normalizePagination(options);
  const total = await countSchedules(queryString);

  return {
    schedules,
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + schedules.length < total,
    },
  };
}

exports.searchSchedulesWithPagination = searchSchedulesWithPagination;

async function searchFollowUpsWithPagination(where, options, priorityIds = []) {
  const replies = priorityIds.filter(id => Number.isSafeInteger(id) && id > 0);
  const priorityOrder = [];
  if (replies.length) {
    // An incoming reply needs review even before the planned next contact.
    // Keep the lab, training, deferral and do-not-contact filters intact.
    const { "$Family.NextContactDate$": nextContact, ...filters } = where;
    where = { ...filters, [Op.or]: [
      { id: { [Op.in]: replies } }, { "$Family.NextContactDate$": nextContact },
    ] };
    // FIELD returns zero for non-replies. Reverse the newest-first list so
    // descending order places the newest reply first and ordinary rows last.
    priorityOrder.push([Sequelize.literal("FIELD(`Schedule`.`id`, " + [...replies].reverse().join(",") + ")"), "DESC"]);
  }
  const { limit, offset } = normalizePagination(options);
  const page = await model.schedule.findAll({
    attributes: ["id", "DeferredUntil"],
    where,
    include: buildScheduleCountInclude(),
    group: ["Schedule.id", "Schedule.DeferredUntil"],
    order: [
      ...priorityOrder,
      [Sequelize.literal("`Schedule`.`DeferredUntil` IS NULL"), "ASC"],
      ["DeferredUntil", "ASC"],
      ["id", "ASC"],
    ],
    subQuery: false,
    raw: true,
    limit,
    offset,
  });
  const ids = page.map(({ id }) => id);
  const rows = ids.length ? await model.schedule.findAll({
    where: { ...where, id: { [Op.in]: ids } },
    include: buildScheduleSearchInclude(),
  }) : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const schedules = ids.map((id) => byId.get(id)).filter(Boolean);
  const total = await countSchedules(where);
  return { schedules, pagination: { limit, offset, total, hasMore: offset + ids.length < total } };
}

exports.searchFollowUpsWithPagination = searchFollowUpsWithPagination;

/**
 * Sets the closure fields (ClosedBy, ClosedAt, StatusBeforeClosure) from the
 * schedule's status; values sent by the client are ignored.
 * Record when staff set Rejected and clear its metadata when the status changes.
 * An edit to an already Rejected schedule preserves its original outcome.
 */
function applyClosureFields(scheduleInfo, { creating, previousStatus }) {
  delete scheduleInfo.ClosedBy;
  delete scheduleInfo.ClosedAt;
  delete scheduleInfo.StatusBeforeClosure;

  if (scheduleInfo.Status === "Rejected" && (creating || previousStatus !== "Rejected")) {
    scheduleInfo.ClosedBy = "staff";
    scheduleInfo.ClosedAt = new Date();
    if (!creating) scheduleInfo.StatusBeforeClosure = null;
  } else if (!creating && scheduleInfo.Status && scheduleInfo.Status !== "Rejected") {
    scheduleInfo.ClosedBy = null;
    scheduleInfo.ClosedAt = null;
    scheduleInfo.StatusBeforeClosure = null;
  }
  return scheduleInfo;
}

exports.applyClosureFields = applyClosureFields;

/**
 * Only the dedicated deferral and reminder paths set these fields. Clear them
 * when an invitation leaves the open follow-up workflow.
 */

function applyDeferralFields(scheduleInfo, { creating = false } = {}) {
  delete scheduleInfo.DeferredUntil;
  delete scheduleInfo.DeferredNote;

  delete scheduleInfo.AvailabilityPromptedAt;
  delete scheduleInfo.FollowUpAttemptedAt;
  delete scheduleInfo.FollowUpAttemptedBy;

  if (!creating && (Number(scheduleInfo.Completed) === 1 ||
      (scheduleInfo.Status && !OPEN_STATUSES.includes(scheduleInfo.Status)))) {
    scheduleInfo.DeferredUntil = null;
    scheduleInfo.DeferredNote = null;
    scheduleInfo.AvailabilityPromptedAt = null;
  }
  return scheduleInfo;
}

exports.applyDeferralFields = applyDeferralFields;

/**
 * Splits a new schedule's appointments into ones that already exist for the
 * same child and study (moved here by rescheduling) and new attempts.
 */
async function splitMovedAppointments(appointments, familyId, transaction) {
  const moved = appointments.filter((app) => app.id || app.FK_Schedule);
  if (!moved.length) return { moved, added: appointments };
  const stored = await model.appointment.findAll({
    attributes: ["id", "FK_Child", "FK_Study", "FK_Family", "FK_Schedule"],
    where: { id: moved.map((app) => app.id), FK_Family: familyId },
    include: [{ model: model.schedule, attributes: ["Completed", "Status"], required: true }],
    transaction,
    lock: true,
  });
  const byId = new Map(stored.map((row) => [Number(row.id), row]));
  for (const app of moved) {
    const row = byId.get(Number(app.id));
    if (!row || Number(row.FK_Child) !== Number(app.FK_Child) ||
        Number(row.FK_Study) !== Number(app.FK_Study) ||
        Number(row.FK_Schedule) !== Number(app.FK_Schedule) ||
        (Number(row.Schedule.Completed) === 1 && ["Confirmed", "Rejected"].includes(row.Schedule.Status))) {
      throw Object.assign(new Error("The appointment being rescheduled has changed. Reload the schedule."), { status: 409 });
    }
  }
  return { moved, added: appointments.filter((app) => !moved.includes(app)) };
}

// Only appointments on this schedule can be updated. Fill in the stored pair
// for partial edits so changing just the child or study still gets checked.
async function changedAppointments(appointments, scheduleId, transaction) {
  const ids = appointments.filter((app) => app.id).map((app) => Number(app.id));
  const stored = ids.length ? await model.appointment.findAll({
    attributes: ["id", "FK_Child", "FK_Study"],
    where: { id: ids, FK_Schedule: scheduleId }, transaction, lock: true,
  }) : [];
  const byId = new Map(stored.map((row) => [Number(row.id), row]));
  return appointments.filter((app) => {
    if (!app.id) return true;
    const row = byId.get(Number(app.id));
    if (!row) throw Object.assign(new Error("An appointment is no longer on this schedule."), { status: 409 });
    if (app.FK_Child === undefined) app.FK_Child = row.FK_Child;
    if (app.FK_Study === undefined) app.FK_Study = row.FK_Study;
    return Number(app.FK_Child) !== Number(row.FK_Child) || Number(app.FK_Study) !== Number(row.FK_Study);
  });
}

/**
 * Saves a schedule, appointments and assignments before calendar synchronization.
 */
exports.createSchedule = async (newScheduleInfo, oAuth2Client, labId, timeZone, requesterId) => {
  newScheduleInfo.AppointmentTime = newScheduleInfo.AppointmentTime
    ? normalizeAppointmentTime(newScheduleInfo.AppointmentTime, timeZone)
    : null;
  applyClosureFields(newScheduleInfo, { creating: true });
  applyDeferralFields(newScheduleInfo, { creating: true });

  return reengagement.appointmentTransaction(async (transaction) => {
    // Recording a decline books nothing, so it is allowed for a locked family.
    if (newScheduleInfo.Status !== "Rejected") {
      await assertFamilyAvailable(newScheduleInfo.FK_Family, labId, transaction);
    }
    for (const app of newScheduleInfo.Appointments) app.FK_Family = newScheduleInfo.FK_Family;
    // Appointments that already exist and are being moved to this new schedule
    // (rescheduling) are not new attempts, so they need no re-engagement exception.
    const { moved, added } = await splitMovedAppointments(newScheduleInfo.Appointments, newScheduleInfo.FK_Family, transaction);
    reengagement.assertUniquePairs(newScheduleInfo.Appointments);
    const claims = await reengagement.claimExceptionsForNewAppointments(added, {
      transaction, requesterId,
    });

    delete newScheduleInfo.BookedDurationMinutes;
    if (newScheduleInfo.offerBooking) {
      await require("./scheduleTimeOfferService").applyBooking(newScheduleInfo, labId, transaction, requesterId);
    }
    // Keep existing appointment IDs on a move, including links from used approvals.
    const schedule = await model.schedule.create({ ...newScheduleInfo, Appointments: added }, {
      include: [model.appointment],
      transaction,
    });
    const movedIds = new Set(moved.map((app) => Number(app.id)));
    const inserted = schedule.Appointments || [];
    let insertIndex = 0;
    const savedAppointments = [];
    for (const app of newScheduleInfo.Appointments) {
      if (!movedIds.has(Number(app.id))) {
        savedAppointments.push(inserted[insertIndex++]);
        continue;
      }
      await model.appointment.update({ FK_Schedule: schedule.id }, { where: { id: app.id }, transaction });
      // The old schedule is left with no appointments; snapshot its study/child
      // so history views (TimelineCard) can still name it. First move wins.
      if (app.FK_Schedule && app.FK_Schedule !== schedule.id) {
        await model.schedule.update(
          { SnapshotStudyId: app.FK_Study, SnapshotChildId: app.FK_Child },
          { where: { id: app.FK_Schedule, SnapshotStudyId: null }, transaction }
        );
      }
      await model.experimenterAssignment.destroy({ where: { FK_Appointment: app.id }, transaction });
      await model.experimenterAssignment_2nd.destroy({ where: { FK_Appointment: app.id }, transaction });
      savedAppointments.push({ id: app.id, FK_Schedule: schedule.id, FK_Child: app.FK_Child,
        FK_Study: app.FK_Study, FK_Family: app.FK_Family, eventURL: app.eventURL, calendarEventId: app.calendarEventId });
    }
    await reengagement.markExceptionsUsed(claims, inserted, { transaction });

    // 3. Assign Experimenters if Confirmed
    if (newScheduleInfo.Status === "Confirmed") {
      let experimenterList = [];
      let experimenter_2ndList = [];

      for (let i = 0; i < savedAppointments.length; i++) {
        let appointmentId = savedAppointments[i].id;

        (newScheduleInfo.Appointments[i].Experimenters || []).forEach(exp => {
          experimenterList.push({ FK_Experimenter: exp, FK_Appointment: appointmentId });
        });

        (newScheduleInfo.Appointments[i].Experimenters_2nd || []).forEach(exp => {
          experimenter_2ndList.push({ FK_Experimenter: exp, FK_Appointment: appointmentId });
        });
      }

      if (experimenterList.length > 0) await model.experimenterAssignment.bulkCreate(experimenterList, { transaction });
      if (experimenter_2ndList.length > 0) await model.experimenterAssignment_2nd.bulkCreate(experimenter_2ndList, { transaction });
    }

    // 4. Update Family's Assigned Lab
    if (newScheduleInfo.Status === "Rejected") {
      await releaseFamilyLock(newScheduleInfo.FK_Family, labId, { transaction });
    } else if (newScheduleInfo.FK_Family) {
      await model.family.update({ AssignedLab: labId }, {
        where: { id: newScheduleInfo.FK_Family }, transaction,
      });
    }

    // Return the created schedule with appointment IDs (frontend already has full data)
    return { ...schedule.get({ plain: true }), Appointments: savedAppointments.map((app) => app.get?.({ plain: true }) || app) };
  });
};

/**
 * Updates a schedule, recreating appointments/assignments, and updating Family status.
 */
exports.updateSchedule = async (updatedScheduleInfo, oAuth2Client, labId, timeZone, requesterId) => {
  if (updatedScheduleInfo.AppointmentTime) {
    updatedScheduleInfo.AppointmentTime = normalizeAppointmentTime(
      updatedScheduleInfo.AppointmentTime,
      timeZone
    );
  }

  await reengagement.appointmentTransaction(async (transaction) => {
    const parent = await model.schedule.findByPk(updatedScheduleInfo.id, {
      attributes: ["id", "Status", "FK_Family", "AppointmentTime"], transaction, lock: true,
    });
    if (!parent) throw Object.assign(new Error("Schedule not found."), { status: 404 });
    applyClosureFields(updatedScheduleInfo, { creating: false, previousStatus: parent.Status });
    applyDeferralFields(updatedScheduleInfo);
    // Appointments added in this update, or existing ones moved to another child
    // or study, are new attempts and may need a re-engagement exception.
    for (const app of updatedScheduleInfo.Appointments) {
      app.FK_Family = parent.FK_Family;
      app.FK_Schedule = parent.id;
    }
    updatedScheduleInfo.FK_Family = parent.FK_Family;
    // Closing an old schedule is always allowed; keeping one open is not once
    // another lab holds the family.
    if (["Confirmed", "Rescheduling", "TBD"].includes(updatedScheduleInfo.Status)) {
      await assertFamilyAvailable(parent.FK_Family, labId, transaction);
    }
    delete updatedScheduleInfo.BookedDurationMinutes;
    if (updatedScheduleInfo.Status === "Confirmed") {
      if (updatedScheduleInfo.offerBooking) {
        await require("./scheduleTimeOfferService").applyBooking(updatedScheduleInfo, labId, transaction, requesterId);
      } else if (parent.Status !== "Confirmed" || +new Date(parent.AppointmentTime) !== +updatedScheduleInfo.AppointmentTime) {
        updatedScheduleInfo.BookedDurationMinutes = null;
      }
    }
    const attempts = await changedAppointments(updatedScheduleInfo.Appointments, parent.id, transaction);
    const claims = await reengagement.claimExceptionsForNewAppointments(attempts, {
      transaction, requesterId,
      excludeAppointmentIds: attempts.filter((app) => app.id).map((app) => app.id),
    });

    // 1. ALWAYS Process Appointments (Regardless of Schedule Status)
    let experimenterList = [];
    let experimenter_2ndList = [];

    for (const appointment of updatedScheduleInfo.Appointments) {
      // Create new appointment if one was added during the update
      if (!appointment.id) {
        const newAppointment = await model.appointment.create({
          ...appointment,
          FK_Schedule: updatedScheduleInfo.id
        }, { transaction });
        appointment.id = newAppointment.id;
      } else {
        // Update existing appointment
        await model.appointment.update(appointment, { where: { id: appointment.id }, transaction });

        // Clear old experimenters so we can safely recreate them below if needed
        await model.experimenterAssignment.destroy({ where: { FK_Appointment: appointment.id }, transaction });
        await model.experimenterAssignment_2nd.destroy({ where: { FK_Appointment: appointment.id }, transaction });
        updatedScheduleInfo.Reminded = 0;
      }

      // Only queue up new experimenter assignments if the schedule is firmly Confirmed
      if (updatedScheduleInfo.Status === "Confirmed") {
        (appointment.Experimenters || []).forEach(exp => {
          experimenterList.push({ FK_Experimenter: exp, FK_Appointment: appointment.id });
        });
        (appointment.Experimenters_2nd || []).forEach(exp => {
          experimenter_2ndList.push({ FK_Experimenter: exp, FK_Appointment: appointment.id });
        });
      }
    }

    await reengagement.markExceptionsUsed(claims, attempts, { transaction });

    // 2. Re-assign experimenters
    if (experimenterList.length > 0) await model.experimenterAssignment.bulkCreate(experimenterList, { transaction });
    if (experimenter_2ndList.length > 0) await model.experimenterAssignment_2nd.bulkCreate(experimenter_2ndList, { transaction });

    // 3. Handle Status-Specific Logic (Family Lab Assignment & Completion)
    switch (updatedScheduleInfo.Status) {
      case "Confirmed":
      case "Rescheduling":
      case "TBD":
        updatedScheduleInfo.Completed = false;
        if (updatedScheduleInfo.FK_Family) {
          await model.family.update({ AssignedLab: labId }, {
            where: { id: updatedScheduleInfo.FK_Family }, transaction,
          });
        }
        break;

      case "Cancelled":
      case "Rejected":
      case "No Show":
      case "Rescheduled":
        // `Rescheduled` means this appointment was replaced by a new one, so the
        // old row is finished. The status label is preserved (NOT rewritten to
        // Rejected) and the family is left assigned — it continues on the new
        // appointment (see docs/auto-completion-orphans-plan.md).
        updatedScheduleInfo.Completed = true;
        break;
    }

    // 4. Update the Schedule Record itself
    await model.schedule.update(updatedScheduleInfo, { where: { id: updatedScheduleInfo.id }, transaction });
    if (["Cancelled", "Rejected", "No Show"].includes(updatedScheduleInfo.Status)) {
      await releaseFamilyLock(updatedScheduleInfo.FK_Family, labId, { transaction });
    }
  });

  // Close any offered-times form the new status ends (see scheduleTimeOfferService).
  setImmediate(() => require("./scheduleTimeOfferService").onScheduleChanged(updatedScheduleInfo.id));

  // 5. Return the fully populated updated Schedule
  const updated = await searchSchedules({ id: updatedScheduleInfo.id });
  return updated[0];
};

/**
 * Deletes a schedule and its associated calendar events safely.
 */
exports.deleteSchedule = async (scheduleId, oAuth2Client) => {
  const schedule = await model.schedule.findOne({ where: { id: scheduleId } });

  // Safely delete the Google Calendar event if it exists
  if (schedule && schedule.calendarEventId && oAuth2Client) {
    try {
      await calendarService.deleteEvent(oAuth2Client, "primary", schedule.calendarEventId);
    } catch (error) {
      console.warn(`Could not delete calendar event ${schedule.calendarEventId}:`, error.message);
    }
  }

  // Delete the schedule from the database
  await model.schedule.destroy({ where: { id: scheduleId } });
  // With nothing else open, the deleted schedule must not leave the family locked.
  if (schedule?.FK_Family &&
      !await model.schedule.count({ where: { FK_Family: schedule.FK_Family, Completed: 0 } })) {
    await releaseFamilyLock(schedule.FK_Family);
  }
  setImmediate(() => require("./scheduleTimeOfferService").onScheduleChanged(scheduleId));
};
