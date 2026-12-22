const { lessons, casesFor } = require("./curriculum");
const db = require("../../models/DRDB");
const { requireInput } = require("./scenarios");
const { Op } = require("sequelize");

const exercises = [
  ["history", "Explore family history"],
  ["family", "Add a family"],
  ["recruit", "Recruit a child"],
  ["offer", "Offer three times"],
  ["confirm", "Confirm a visit"],
  ["change", "Reschedule and cancel"]
];
const parse = value => (typeof value === "string" ? JSON.parse(value) : value);

function milestones(done = {}) {
  const result = {};
  for (const key of ["history", "offer", "cancel", ...lessons.map(([key]) => key)]) {
    const value = done[key];
    if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
      result[key] = new Date(value).toISOString();
    }
  }
  return result;
}

async function archive(session, workspace, transaction) {
  if (!workspace) return;
  await db.trainingResult.create(
    {
      sessionId: session.id,
      FK_Personnel: session.FK_Personnel,
      FK_Lab: session.FK_Lab,
      level: session.level,
      hasStudy: Boolean(workspace.studyId),
      milestones: {
        ...milestones({ ...workspace.done, ...workspace.earned }),
        ...(workspace.curriculum ? { curriculum: 1 } : {}),
        ...(workspace.multiId ? { multiStudy: true } : {}),
        ...(workspace.records ? { recordCases: true } : {}),
        ...(workspace.practiceOffers ? { practiceOffers: true } : {})
      },
      lastActivityAt: session.lastActivityAt,
      endedAt: new Date()
    },
    { transaction }
  );
}

function attempt(row) {
  const live = !row.endedAt;
  const workspace = live && parse(row.progress)?.workspace;
  const hasStudy = live ? !!workspace?.studyId : !!row.hasStudy;
  const saved = live ? workspace : parse(row.milestones);
  const practiceOffers = !!saved?.practiceOffers;
  const done = milestones(live ? { ...workspace?.done, ...workspace?.earned } : saved);
  const tasks = (saved?.curriculum ? casesFor(saved) : exercises).map(([key, title, group]) => {
    const available =
      ["history", "family"].includes(key) ||
      (hasStudy && (key !== "offer" || practiceOffers || row.level === "full"));
    const completedAt =
      key === "change" ? done.move && done.cancel && [done.move, done.cancel].sort().pop() : done[key];
    return { key, title, group, available, completedAt: (available && completedAt) || null };
  });
  const count = tasks.filter(t => t.completedAt).length;
  const total = tasks.filter(t => t.available).length;
  const finished = hasStudy && count === total;
  const state = live && +row.expiresAt <= Date.now() ? "expired" : row.status || "ended";
  return {
    sessionId: live ? row.id : row.sessionId,
    level: row.level,
    state,
    lastActivityAt: row.lastActivityAt,
    endedAt: row.endedAt || null,
    completedAt: finished
      ? tasks
          .map(t => t.completedAt)
          .filter(Boolean)
          .sort()
          .pop()
      : null,
    limited: !hasStudy,
    count,
    total,
    tasks,
    movedAt: done.move || null,
    cancelledAt: done.cancel || null
  };
}

async function roster(user) {
  requireInput(["Admin", "PI", "Lab manager"].includes(user.Role), "Trainer access required.", 403);
  const scope = { FK_Lab: user.FK_Lab };
  const people = await db.personnel.findAll({
    where: { ...scope, Active: 1, Retired: 0 },
    attributes: ["id", "Name", "Role"],
    order: [
      ["Name", "ASC"],
      ["id", "ASC"]
    ]
  });
  if (!people.length) return [];
  const where = { ...scope, FK_Personnel: { [Op.in]: people.map(p => p.id) } };
  const open = await db.trainingSession.findAll({
    where: { ...where, scenarioVersion: 2, status: { [Op.ne]: "closed" } },
    attributes: ["id", "FK_Personnel", "level", "status", "expiresAt", "lastActivityAt", "progress"]
  });
  const history = await db.trainingResult.findAll({ where });
  const members = new Map(people.map(p => [p.id, { id: p.id, name: p.Name, role: p.Role, attempts: [] }]));
  const seen = new Set();
  for (const row of [...history, ...open]) {
    const entry = attempt(row);
    if (seen.has(entry.sessionId)) continue;
    seen.add(entry.sessionId);
    members.get(row.FK_Personnel)?.attempts.push(entry);
  }
  for (const member of members.values()) member.attempts.sort((a, b) => b.sessionId - a.sessionId);
  return [...members.values()];
}
module.exports = { archive, roster, attempt };
