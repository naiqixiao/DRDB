// Re-engagement exceptions: let staff recruit a child again for a study the
// child already had an appointment for. See docs/family-reengagement-plan.md.
//
// An exception lifts exactly one exclusion: "a prior appointment for this
// study". Age, contact preferences and study criteria are never lifted.

const { Op, fn, col, Transaction } = require("sequelize");
const moment = require("moment");
const model = require("../models/DRDB");
const { deriveScheduleOutcome, OUTCOMES } = require("../utils/scheduleOutcome");
const { explainIneligibility } = require("../utils/studyEligibility");

const APPROVER_ROLES = new Set(["Admin", "PI", "Lab manager"]);
const DEFAULT_EXPIRY_DAYS = 30;
const MAX_EXPIRY_DAYS = 365;
const MAX_RATIONALE_LENGTH = 2000;

// Everything explainIneligibility needs from the study.
const STUDY_ELIGIBILITY_INCLUDE = [
  { model: model.studyAgeGroup, as: "AgeGroups" },
  { model: model.study, as: "Prerequisites", attributes: ["id"], through: { attributes: [] } },
  { model: model.study, as: "Exclusions", attributes: ["id"], through: { attributes: [] } },
];
const CHILD_ELIGIBILITY_FIELDS = ["id", "Name", "DoB", "Age", "FK_Family", "ASD", "HearingLoss", "VisionLoss", "PrematureBirth", "Illness"];
const FAMILY_ELIGIBILITY_FIELDS = ["id", "NamePrimary", "LastContactDate", "NextContactDate", "NoMoreContact", "OnlineStudyOnly", "AutismHistory", "TrainingSet", "AssignedLab"];

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function activeWhere(now = new Date()) {
  return { RevokedAt: null, FK_Appointment_Used: null, ExpiresAt: { [Op.gt]: now } };
}

function isActive(exception, now = new Date()) {
  return !exception.RevokedAt && !exception.FK_Appointment_Used && new Date(exception.ExpiresAt) > now;
}

// ─── Requester and access ─────────────────────────────────────────────

/** The signed-in person, if they are a current member of a lab. */
async function getRequester(userId, transaction) {
  if (!userId) return null;
  const person = await model.personnel.findByPk(userId, {
    attributes: ["id", "Name", "Email", "Role", "FK_Lab", "Retired", "Active"],
    transaction,
  });
  if (!person || person.Retired || person.Active === false || person.Active === 0 || !person.FK_Lab) return null;
  return person;
}

function approvalSettingKey(labId) {
  return `LabReengagementApproval_${labId}`;
}

// Lock the lab row even when no setting exists yet, so enabling approval and
// using a direct recruitment record are ordered by their commits.
async function lockPolicy(labId, transaction) {
  await model.lab.findByPk(labId, { attributes: ["id"], lock: true, transaction });
}

function appointmentTransaction(work) {
  // A booking that waited for a child lock needs to see the booking that committed ahead of it.
  return model.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, work);
}

async function requiresApproval(labId, transaction) {
  const key = approvalSettingKey(labId);
  const row = await model.systemSetting.findOne({
    where: { SettingKey: key },
    transaction,
  });
  return row?.SettingKey === key && row.SettingValue === "true";
}

function canApprove(requester) {
  return Boolean(requester) && APPROVER_ROLES.has(requester.Role);
}

/** Loads a study the requester's lab owns; other labs' studies look absent. */
async function findLabStudy(studyId, requester, options = {}) {
  const study = await model.study.findByPk(studyId, options);
  if (!study || Number(study.FK_Lab) !== Number(requester.FK_Lab)) {
    throw httpError(404, "Study not found.");
  }
  return study;
}

// ─── Create and revoke ────────────────────────────────────────────────

function resolveExpiry(expiresAt, now = new Date()) {
  if (expiresAt === undefined || expiresAt === null || expiresAt === "") {
    return moment(now).add(DEFAULT_EXPIRY_DAYS, "days").toDate();
  }
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) throw httpError(400, "Expiry must be a valid date.");
  if (date <= now) throw httpError(400, "Expiry must be in the future.");
  if (date > moment(now).add(MAX_EXPIRY_DAYS, "days").toDate()) {
    throw httpError(400, `Expiry can be at most ${MAX_EXPIRY_DAYS} days away.`);
  }
  return date;
}

/**
 * Grants an exception. Creating one never contacts the family.
 * Idempotent: if an active exception exists for the child and study, it is
 * returned with created=false.
 */
async function createException({ childId, studyId, rationale, expiresAt, direct = false }, requester) {
  if (!requester) throw httpError(403, "An active lab member is required.");
  if (!direct && !canApprove(requester)) throw httpError(403, "Only an Admin, PI, or Lab manager can allow re-engagement.");

  const childIdNum = Number(childId);
  const studyIdNum = Number(studyId);
  if (!isValidId(childIdNum) || !isValidId(studyIdNum)) {
    throw httpError(400, "childId and studyId are required.");
  }
  const reason = direct ? "Added to recruitment from Revisit Families" :
    typeof rationale === "string" ? rationale.trim() : "";
  if (!reason) throw httpError(400, "A reason is required.");
  if (reason.length > MAX_RATIONALE_LENGTH) throw httpError(400, `The reason can be at most ${MAX_RATIONALE_LENGTH} characters.`);
  const now = new Date();
  const expiry = resolveExpiry(direct ? undefined : expiresAt, now);

  return appointmentTransaction(async (transaction) => {
    await lockChildren([childIdNum], transaction);
    const study = await findLabStudy(studyIdNum, requester, { include: STUDY_ELIGIBILITY_INCLUDE, transaction });
    const child = await model.child.findByPk(childIdNum, {
      transaction,
      attributes: CHILD_ELIGIBILITY_FIELDS,
      include: [{ model: model.family, attributes: FAMILY_ELIGIBILITY_FIELDS }],
    });
    if (!child) throw httpError(404, "Child not found.");

    await lockPolicy(study.FK_Lab, transaction);
    if (direct && await requiresApproval(study.FK_Lab, transaction)) {
      throw httpError(403, "This lab requires approval before re-engagement. Reopen Revisit families to refresh.");
    }

    const appointments = await childAppointments([childIdNum], transaction);
    const earlier = appointments.filter((appointment) => Number(appointment.FK_Study) === studyIdNum);
    if (earlier.length === 0) {
      throw httpError(400, "This child has no earlier appointment for this study.");
    }
    validateCandidate(child, study, earlier, appointments);

    const existing = await model.reengagementException.findOne({
      where: {
        FK_Child: childIdNum,
        FK_Study: studyIdNum,
        ...activeWhere(now),
        ...(direct ? {} : { DirectRecruitment: false }),
      },
      transaction,
    });
    if (existing) return { exception: existing, created: false };

    const exception = await model.reengagementException.create({
      FK_Child: childIdNum,
      FK_Study: studyIdNum,
      Rationale: reason,
      DirectRecruitment: direct,
      CreatedBy: requester.id,
      ExpiresAt: expiry,
    }, { transaction });
    return { exception, created: true };
  });
}

/**
 * Revokes an unused exception. Any active member of the study's lab may
 * revoke (granting needs an approver). Revoking twice is harmless.
 */
async function revokeException(exceptionId, requester) {
  if (!requester) throw httpError(403, "An active lab member is required.");

  const exception = await model.reengagementException.findByPk(exceptionId, {
    include: [{ model: model.study, attributes: ["FK_Lab"] }],
  });
  if (!exception || Number(exception.Study?.FK_Lab) !== Number(requester.FK_Lab)) {
    throw httpError(404, "Exception not found.");
  }
  // Revoking twice is harmless, but only the first call changes anything.
  if (exception.RevokedAt) return { exception, revoked: false };
  if (exception.FK_Appointment_Used) {
    throw httpError(409, "This exception was already used for an appointment and cannot be revoked.");
  }

  const [count] = await model.reengagementException.update(
    { RevokedBy: requester.id, RevokedAt: new Date() },
    { where: { id: exception.id, RevokedAt: null, FK_Appointment_Used: null } }
  );
  if (count === 0) throw httpError(409, "This exception changed while it was being revoked. Reload and try again.");
  return { exception: await model.reengagementException.findByPk(exception.id), revoked: true };
}

// ─── Listing ──────────────────────────────────────────────────────────

/** All exceptions (active and past) for a family's children, in the requester's lab. */
async function listForFamily(familyId, requester) {
  const familyIdNum = Number(familyId);
  if (!isValidId(familyIdNum)) throw httpError(400, "family is required.");

  const exceptions = await model.reengagementException.findAll({
    include: [
      { model: model.child, attributes: ["id", "Name", "FK_Family"], where: { FK_Family: familyIdNum } },
      { model: model.study, attributes: ["id", "StudyName", "FK_Lab"], where: { FK_Lab: requester.FK_Lab } },
      { model: model.personnel, as: "Creator", attributes: ["id", "Name"] },
      { model: model.personnel, as: "Revoker", attributes: ["id", "Name"] },
    ],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
  });
  const now = new Date();
  const active = exceptions.filter((exception) => isActive(exception, now));
  const history = await childAppointments([...new Set(active.map((exception) => exception.FK_Child))]);
  const approvalRequired = active.some((exception) => exception.DirectRecruitment) &&
    await requiresApproval(requester.FK_Lab);
  return exceptions.map((exception) => ({
    ...exception.get({ plain: true }),
    active: isActive(exception, now) && !(approvalRequired && exception.DirectRecruitment) &&
      hasClosedHistory(history, exception.FK_Child, exception.FK_Study),
  }));
}

/** Child ids with an active exception for a study (used by recruitment search). */
async function activeChildIdsForStudy(studyId, labId) {
  const rows = await model.reengagementException.findAll({
    attributes: ["FK_Child", "DirectRecruitment"],
    where: { FK_Study: studyId, ...activeWhere() },
    raw: true,
  });
  const approvalRequired = rows.some((row) => row.DirectRecruitment) && await requiresApproval(labId);
  const ids = [...new Set(rows.filter((row) => !approvalRequired || !row.DirectRecruitment).map((row) => row.FK_Child))];
  const history = await childAppointments(ids, undefined, studyId);
  return ids.filter((id) => hasClosedHistory(history, id, studyId));
}

/** All of these children's appointments, with schedule status, for participation rules. */
async function childAppointments(childIds, transaction, studyId) {
  if (childIds.length === 0) return [];
  return model.appointment.findAll({
    transaction,
    attributes: ["id", "FK_Child", "FK_Study"],
    where: { FK_Child: { [Op.in]: childIds }, ...(studyId ? { FK_Study: studyId } : {}) },
    include: [{ model: model.schedule, attributes: ["Status", "Completed"] }],
  });
}

/**
 * Reasons other than the earlier appointment that would stop recruitment:
 * contact preferences plus every study criterion (age, online-only,
 * participation rules, ASD, hearing, vision, premature birth, illness).
 */
function remainingBlockers(child, family, study, appointments = []) {
  const blockers = [];
  if (study.Completed) blockers.push("Study is closed to recruitment");
  if (!family) blockers.push("Family record is missing");
  if (family?.NoMoreContact) blockers.push("Family asked not to be contacted");
  if (family?.NextContactDate && moment(family.NextContactDate).isAfter(moment().startOf("day"))) {
    blockers.push(`Next contact date is ${moment(family.NextContactDate).format("YYYY-MM-DD")}`);
  }
  if (family?.AssignedLab && Number(family.AssignedLab) !== Number(study.FK_Lab)) {
    blockers.push("Family is booked with another lab");
  }
  const ownAppointments = appointments.filter((appointment) => Number(appointment.FK_Child) === Number(child.id));
  blockers.push(...explainIneligibility(study, child, family, ownAppointments));
  return blockers;
}

function isValidId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

async function lockChildren(childIds, transaction) {
  if (childIds.length === 0) return;
  await model.child.findAll({
    attributes: ["id"],
    where: { id: { [Op.in]: childIds } },
    order: [["id", "ASC"]],
    transaction,
    lock: true,
  });
}

function validateCandidate(child, study, earlier, appointments) {
  if (!canRevisitSchedules(earlier.map((appointment) => appointment.Schedule))) {
    throw httpError(409, "Re-engagement requires closed schedules and no completed participation in this study.");
  }
  const blockers = remainingBlockers(child, child.Family, study, appointments);
  if (blockers.length) throw httpError(409, `This child is no longer eligible for re-engagement. ${blockers.join(". ")}.`);
}

function hasClosedHistory(appointments, childId, studyId) {
  const earlier = appointments.filter((app) => Number(app.FK_Child) === Number(childId) &&
    Number(app.FK_Study) === Number(studyId));
  return earlier.length > 0 && canRevisitSchedules(earlier.map((app) => app.Schedule));
}

function canRevisitSchedules(schedules) {
  return schedules.every((schedule) => Number(schedule?.Completed) === 1 && schedule.Status !== "Confirmed");
}

const SCHEDULE_FIELDS = ["id", "Status", "Completed", "AppointmentTime", "createdAt", "updatedAt", "ClosedBy", "ClosedAt", "StatusBeforeClosure", "DeferredUntil", "DeferredNote", "FollowUpAttemptedAt"];

/**
 * Children who had an earlier appointment for the study, whose schedules for it
 * are all closed, and who did not take part. Each row has the derived outcome of
 * the latest schedule, remaining blockers and any active exception.
 */
async function listCandidates({ studyId, outcome, limit = 50, offset = 0, familyWhere = { TrainingSet: false, TrainingSessionId: null } }, requester) {
  const studyIdNum = Number(studyId);
  if (!isValidId(studyIdNum)) throw httpError(400, "study is required.");
  if (outcome && !Object.values(OUTCOMES).includes(outcome)) throw httpError(400, "Unknown outcome filter.");

  const study = await findLabStudy(studyIdNum, requester, { include: STUDY_ELIGIBILITY_INCLUDE });

  const approvalRequired = await requiresApproval(study.FK_Lab);
  const appointments = await model.appointment.findAll({
    attributes: ["id", "FK_Child"],
    where: { FK_Study: studyIdNum },
    include: [
      { model: model.schedule, attributes: SCHEDULE_FIELDS },
      {
        model: model.child,
        attributes: CHILD_ELIGIBILITY_FIELDS,
        required: true,
        include: [{
          model: model.family,
          attributes: FAMILY_ELIGIBILITY_FIELDS,
          where: familyWhere,
        }],
      },
    ],
  });

  const byChild = new Map();
  for (const appointment of appointments) {
    const entry = byChild.get(appointment.FK_Child) || { child: appointment.Child, schedules: [] };
    entry.schedules.push(appointment.Schedule);
    byChild.set(appointment.FK_Child, entry);
  }

  let rows = [];
  for (const { child, schedules } of byChild.values()) {
    if (!canRevisitSchedules(schedules)) continue;
    const last = schedules.reduce((latest, schedule) =>
      new Date(schedule.createdAt) - new Date(latest.createdAt) > 0 ||
      (new Date(schedule.createdAt).getTime() === new Date(latest.createdAt).getTime() && schedule.id > latest.id)
        ? schedule : latest);
    const family = child.Family;
    rows.push({
      child: { id: child.id, Name: child.Name, DoB: child.DoB, Age: child.Age },
      family: family ? { id: family.id, NamePrimary: family.NamePrimary, LastContactDate: family.LastContactDate, NextContactDate: family.NextContactDate } : null,
      lastSchedule: Object.fromEntries(SCHEDULE_FIELDS.map((field) => [field, last[field]])),
      ...deriveScheduleOutcome(last),
    });
  }

  if (outcome) rows = rows.filter((row) => row.outcome === outcome);

  const sortTime = (row) => new Date(row.lastSchedule.ClosedAt || row.lastSchedule.updatedAt).getTime();
  rows.sort((a, b) => sortTime(b) - sortTime(a) || a.child.id - b.child.id);

  const limitNum = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
  const offsetNum = Math.max(Number.parseInt(offset, 10) || 0, 0);
  const page = rows.slice(offsetNum, offsetNum + limitNum);
  if (page.length) {
    const ids = page.map((row) => row.child.id);
    const [appointments, exceptions, history] = await Promise.all([
      childAppointments(ids),
      model.reengagementException.findAll({
        where: {
          FK_Study: studyIdNum,
          FK_Child: { [Op.in]: ids },
          ...activeWhere(),
          ...(approvalRequired ? { DirectRecruitment: false } : {}),
        },
        order: [["DirectRecruitment", "DESC"], ["id", "DESC"]],
      }),
      familyContactHistory([...new Set(page.map((row) => row.family.id))]),
    ]);
    const exceptionByChild = new Map(exceptions.map((exception) => [exception.FK_Child, exception]));
    for (const row of page) {
      const { child } = byChild.get(row.child.id);
      const exception = exceptionByChild.get(child.id);
      row.blockers = remainingBlockers(child, child.Family, study, appointments);
      row.contactHistory = history.get(row.family.id);
      row.activeException = exception
        ? { id: exception.id, ExpiresAt: exception.ExpiresAt, Rationale: exception.Rationale }
        : null;
    }
  }
  return {
    approvalRequired,
    candidates: page,
    pagination: { limit: limitNum, offset: offsetNum, total: rows.length, hasMore: offsetNum + page.length < rows.length },
  };
}

async function familyContactHistory(familyIds) {
  const history = new Map(familyIds.map((id) => [id, { contactCount: 0, noResponseCount: 0, lastContact: null }]));
  if (!familyIds.length) return history;

  const [contacts, noResponses] = await Promise.all([
    model.conversations.findAll({
      attributes: ["FK_Family", [fn("COUNT", col("id")), "count"], [fn("MAX", col("Time")), "lastContact"]],
      where: { FK_Family: { [Op.in]: familyIds } },
      group: ["FK_Family"],
      raw: true,
    }),
    model.schedule.findAll({
      attributes: ["FK_Family", [fn("COUNT", col("id")), "count"]],
      where: {
        FK_Family: { [Op.in]: familyIds },
        Status: "Rejected",
        ClosedBy: "auto-completion",
        StatusBeforeClosure: "TBD",
      },
      group: ["FK_Family"],
      raw: true,
    }),
  ]);
  for (const { FK_Family, count, lastContact } of contacts) {
    Object.assign(history.get(FK_Family), { contactCount: Number(count), lastContact });
  }
  for (const { FK_Family, count } of noResponses) {
    history.get(FK_Family).noResponseCount = Number(count);
  }
  return history;
}

// ─── Enforcement when appointments are created ────────────────────────

function assertUniquePairs(appointments) {
  const pairs = new Map();
  for (const { FK_Child, FK_Study, FK_Family } of appointments) {
    const childId = Number(FK_Child);
    const studyId = Number(FK_Study);
    if (!isValidId(childId) || !isValidId(studyId)) {
      throw httpError(400, "Each appointment needs a child and study.");
    }
    const key = `${childId}:${studyId}`;
    if (pairs.has(key)) throw httpError(409, "A child can be booked only once per study in a schedule.");
    pairs.set(key, { childId, studyId, familyId: FK_Family });
  }
  return pairs;
}

/**
 * For each new appointment, checks whether the child already has an
 * appointment for that study. If so, an active exception is required.
 * Call inside the transaction that creates the appointments; returns claims
 * to pass to markExceptionsUsed once the appointments exist.
 *
 * excludeAppointmentIds: appointments being moved or replaced by this same
 * request, which do not count as earlier appointments.
 */
async function claimExceptionsForNewAppointments(appointments, {
  transaction, requesterId, excludeAppointmentIds = [],
} = {}) {
  const pairs = assertUniquePairs(appointments);
  const childIds = [...new Set([...pairs.values()].map((pair) => pair.childId))];
  await lockChildren(childIds, transaction);
  const excluded = new Set(excludeAppointmentIds.map(Number));
  const allAppointments = (await childAppointments(childIds, transaction))
    .filter((appointment) => !excluded.has(Number(appointment.id)));

  const claims = [];
  let requester;
  for (const { childId, studyId, familyId } of pairs.values()) {
    const earlier = allAppointments.filter((app) => Number(app.FK_Child) === childId && Number(app.FK_Study) === studyId);
    if (!earlier.length) continue;

    requester ||= await getRequester(requesterId, transaction);
    if (!requester) throw httpError(403, "An active lab member is required to re-engage a family.");
    const study = await findLabStudy(studyId, requester, { include: STUDY_ELIGIBILITY_INCLUDE, transaction });
    await lockPolicy(study.FK_Lab, transaction);
    const approvalRequired = await requiresApproval(study.FK_Lab, transaction);
    const exception = await model.reengagementException.findOne({
      where: {
        FK_Child: childId, FK_Study: studyId, ...activeWhere(),
        ...(approvalRequired ? { DirectRecruitment: false } : {}),
      },
      order: [["DirectRecruitment", "ASC"], ["createdAt", "ASC"], ["id", "ASC"]],
      transaction,
    });
    if (!exception || (approvalRequired && exception.DirectRecruitment)) {
      throw httpError(409, approvalRequired
        ? "An Admin, PI, or Lab manager must approve re-engagement for this child and study."
        : "Open Revisit families to add this child to recruitment again before saving.");
    }
    const child = await model.child.findByPk(childId, {
      attributes: CHILD_ELIGIBILITY_FIELDS,
      include: [{ model: model.family, attributes: FAMILY_ELIGIBILITY_FIELDS }],
      transaction,
      lock: true,
    });
    if (!child?.Family || Number(child.FK_Family) !== Number(familyId)) {
      throw httpError(409, "The child no longer belongs to this family. Reload the family before scheduling.");
    }
    validateCandidate(child, study, earlier, allAppointments);
    claims.push({ childId, studyId, exceptionId: exception.id });
  }
  return claims;
}

/** Marks each claimed exception as used by the appointment created for it. */
async function markExceptionsUsed(claims, createdAppointments, { transaction } = {}) {
  const usedAt = new Date();
  for (const claim of claims) {
    const appointment = createdAppointments.find((candidate) =>
      Number(candidate.FK_Child) === claim.childId && Number(candidate.FK_Study) === claim.studyId);
    if (!appointment?.id) throw httpError(409, "Could not link the re-engagement record to the appointment.");
    const [count] = await model.reengagementException.update(
      { FK_Appointment_Used: appointment.id, UsedAt: usedAt },
      { where: { id: claim.exceptionId, ...activeWhere(usedAt) }, transaction }
    );
    if (count === 0) {
      // Revoked, expired or used by another request in the meantime.
      throw httpError(409, "The re-engagement exception is no longer active. Reload and try again.");
    }
    // Retire any overlapping authorizations so an older direct record cannot be
    // reused after the same re-engagement attempt is booked.
    await model.reengagementException.update(
      { RevokedAt: usedAt },
      {
        where: {
          FK_Child: claim.childId, FK_Study: claim.studyId,
          id: { [Op.ne]: claim.exceptionId }, ...activeWhere(usedAt),
        },
        transaction,
      }
    );
  }
}

module.exports = {
  APPROVER_ROLES,
  DEFAULT_EXPIRY_DAYS,
  getRequester,
  approvalSettingKey,
  lockPolicy,
  appointmentTransaction,
  assertUniquePairs,
  canApprove,
  createException,
  revokeException,
  listForFamily,
  listCandidates,
  activeChildIdsForStudy,
  claimExceptionsForNewAppointments,
  markExceptionsUsed,
  remainingBlockers,
};
