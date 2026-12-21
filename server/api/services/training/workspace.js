const { syncInbox, handleReply } = require("./inbox");
const { record } = require("./records");
// Version 2 keeps all fictional records in a session-owned document. No rows
// enter recruitment tables or production job queues. Lock only local changes.
const { randomUUID } = require("crypto");
const { Op } = require("sequelize");
const db = require("../../models/DRDB");
const { requireInput, seed, catalog, edit, view } = require("./scenarios");
const cleanup = require("./cleanup");
const account = require("./account");
const { archive } = require("./progress");
const { googleOps, book } = require("./booking");
const inactivityDays = Number(process.env.TRAINING_INACTIVITY_DAYS || 7);
const lifetime =
  (Number.isInteger(inactivityDays) && inactivityDays > 0 && inactivityDays <= 365 ? inactivityDays : 7) *
  86400000;
const leaseTime = 10 * 60000;
const conflict = "Training changed in another tab. Refresh and try again.";
const read = s => (typeof s.progress === "string" ? JSON.parse(s.progress) : s.progress);
const active = s => s && s.status === "active" && +s.expiresAt > Date.now();
const owned = user => ({ FK_Personnel: user.id, FK_Lab: user.FK_Lab, scenarioVersion: 2 });
function summary(s) {
  if (!s) return null;
  // Older attempts can predate the simulated inbox. Project a copy on read.
  const data = read(s);
  const workspace = active(s) && data.workspace ? structuredClone(data.workspace) : null;
  if (workspace) syncInbox(workspace);
  return {
    id: s.id,
    status: s.status,
    level: s.level,
    expiresAt: s.expiresAt,
    simulatedEmail: s.simulatedEmail,
    busy: Boolean(data.lease),
    lastError: s.lastError,
    workspace: workspace ? view(workspace) : null
  };
}
async function member(id) {
  const user =
    id && (await db.personnel.findByPk(id, { attributes: ["id", "FK_Lab", "Role", "Active", "Retired"] }));
  requireInput(user?.Active && !user.Retired && user.FK_Lab, "Active lab membership required.", 403);
  return user;
}
// Recovery must still work if workspace projection or account discovery fails.
// A previous lab's session may only be ended, never resumed or inspected.
async function access(user) {
  const row = await db.trainingSession.findOne({
    where: { FK_Personnel: user.id },
    attributes: ["id", "FK_Lab", "scenarioVersion", "status", "expiresAt"],
    raw: true
  });
  if (!row) return { session: null };
  if (row.FK_Lab !== user.FK_Lab || row.scenarioVersion !== 2)
    return { session: { id: row.id, status: "obsolete" } };
  return { session: { id: row.id, status: row.status, expiresAt: row.expiresAt } };
}
async function status(user) {
  const s = await db.trainingSession.findOne({ where: { FK_Personnel: user.id } });
  if (s && (s.FK_Lab !== user.FK_Lab || s.scenarioVersion === 1)) {
    // Only expose an exit, never records or mailbox details from the previous lab.
    return { session: { id: s.id, status: "obsolete", workspace: null }, canStart: false, connected: false };
  }
  requireInput(!s || s.scenarioVersion === 2, conflict, 409);
  return { session: summary(s), canStart: !s, connected: account.configured(user.FK_Lab) };
}
function operationId(value) {
  requireInput(
    typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value),
    "Missing request ID."
  );
  return value;
}
function locked(user, id, fn) {
  return db.sequelize.transaction(async transaction => {
    const s = await db.trainingSession.findOne({
      where: { ...owned(user), id },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    requireInput(s, conflict, 409);
    return fn(s, transaction);
  });
}
async function persist(s, data, changes, transaction) {
  s.set("progress", data);
  s.changed("progress", true);
  s.set(changes);
  await s.save({ transaction });
  return s;
}
function newSession(user, id, level, details, transaction) {
  return db.trainingSession.create(
    {
      ...owned(user),
      operationId: id,
      status: "provisioning",
      level,
      ...details,
      progress: {},
      lastActivityAt: new Date(),
      expiresAt: new Date(Date.now() + lifetime)
    },
    { transaction }
  );
}
async function start(user, input) {
  const id = operationId(input.operationId);
  input.level ??= "basic";
  requireInput(["basic", "full"].includes(input.level), "Choose basic or full training.");
  const row = await db.sequelize.transaction(async transaction => {
    const current = await db.personnel.findByPk(user.id, { transaction, lock: transaction.LOCK.UPDATE });
    requireInput(
      current?.Active && !current.Retired && current.FK_Lab === user.FK_Lab,
      "Lab membership changed.",
      403
    );
    const existing = await db.trainingSession.findOne({ where: { FK_Personnel: user.id }, transaction });
    if (existing) {
      requireInput(
        existing.operationId === id && existing.level === input.level && existing.FK_Lab === user.FK_Lab,
        conflict,
        409
      );
      return null;
    }
    requireInput(
      !(await db.trainingSession.findOne({ where: { operationId: id }, transaction })),
      conflict,
      409
    );
    const details =
      input.level === "full" ? await account.consume(user, input.proof, undefined, transaction) : {};
    return newSession(user, id, input.level, details, transaction);
  });
  if (row) await run(user, row.id, { action: "setup" });
  return status(user);
}

async function release(s, workspace, transaction) {
  const progress = s.googleAccountId ? cleanup.pending(workspace?.resources) : {};
  await persist(
    s,
    progress,
    {
      status: "closed",
      FK_Personnel: null,
      simulatedEmail: null,
      emailVerifiedAt: null,
      googleAccountId: progress.cleanup ? s.googleAccountId : null,
      lastError: null
    },
    transaction
  );
}

async function close(user, id, input, background) {
  const successor = await db.sequelize.transaction(async transaction => {
    const s = await db.trainingSession.findOne({
      where: { id, FK_Personnel: user.id },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    requireInput(s && [1, 2].includes(s.scenarioVersion) && s.FK_Personnel != null, conflict, 409);
    const reset = input.action === "reset";
    const data = read(s);
    requireInput(!data.lease || data.until <= Date.now(), "Training is busy. Refresh shortly.", 409);
    if (
      background &&
      s.scenarioVersion === 2 &&
      +s.expiresAt > Date.now() &&
      s.status !== "failed" &&
      !(["provisioning", "tearing_down"].includes(s.status) && Date.now() - s.updatedAt > leaseTime)
    )
      return;
    if (reset) {
      const actor = await db.personnel.findByPk(user.id, { transaction });
      requireInput(
        s.scenarioVersion === 2 &&
          s.FK_Lab === user.FK_Lab &&
          actor?.Active &&
          !actor.Retired &&
          actor.FK_Lab === s.FK_Lab,
        conflict,
        409
      );
      requireInput(
        !(await db.trainingSession.findOne({
          where: { operationId: input.operationId },
          transaction
        })),
        conflict,
        409
      );
    }
    if (s.scenarioVersion === 2) await archive(s, data.workspace, transaction);
    await release(s, data.workspace, transaction);
    if (reset) return newSession(user, input.operationId, "basic", {}, transaction);
  });
  if (successor) await run(user, successor.id, { action: "setup" });
}

async function run(user, id, input, background = false) {
  const action = input.action;
  const ending = action === "end" || action === "reset";
  if (action === "reset") operationId(input.operationId);
  if (ending) return close(user, id, input, background);
  const lease = randomUUID();
  const session = await locked(user, id, async (s, tx) => {
    if (!background) {
      const actor = await db.personnel.findByPk(user.id, {
        attributes: ["FK_Lab", "Active", "Retired"],
        transaction: tx
      });
      requireInput(
        actor?.Active && !actor.Retired && actor.FK_Lab === s.FK_Lab,
        "Lab membership changed.",
        403
      );
    }
    const data = read(s);
    requireInput(!data.lease, "Training is busy. Refresh shortly.", 409);
    if (action === "setup") requireInput(s.status === "provisioning", conflict, 409);
    else {
      if (action === "resume")
        requireInput(s.status === "paused" && +s.expiresAt > Date.now(), conflict, 409);
      else if (!(background && action === "poll" && s.status === "paused"))
        requireInput(active(s), conflict, 409);
      if (action === "pause" || action === "resume") {
        await persist(s, data, { status: action === "pause" ? "paused" : "active" }, tx);
        return null;
      }
      if (!background) requireInput(data.workspace.revision === input.revision, conflict, 409);
    }
    return persist(s, { ...data, lease, until: Date.now() + leaseTime }, {}, tx);
  });
  if (!session) return;
  let workspace = read(session).workspace;
  const commit = (changes = {}, finish = false) =>
    locked(user, id, async (s, tx) => {
      const data = read(s);
      requireInput(data.lease === lease, conflict, 409);
      return persist(
        s,
        finish ? { workspace } : { ...data, workspace, until: Date.now() + leaseTime },
        changes,
        tx
      );
    });
  try {
    if (action === "setup") workspace = seed(await catalog(user.FK_Lab), session.level);
    const needsGoogle =
      session.level === "full" &&
      workspace &&
      ((action === "retry" && input.scenario === "confirm") ||
        ["setup", "offer", "poll", "move", "cancel", "confirm", "send"].includes(action));
    let google = needsGoogle
      ? googleOps(session, workspace, await account.connection(user.FK_Lab, session.googleAccountId), () =>
          commit()
        )
      : null;
    const emailOffer = action === "offer" && session.level === "basic" && input.proof;
    if (emailOffer) {
      requireInput(
        (workspace.warning || workspace.curriculum) &&
          !workspace.done.offer &&
          workspace.visits[0]?.status === "TBD",
        "Check room availability before sending an offer."
      );
      const details = await account.consume(user, input.proof, id);
      const client = await account.connection(user.FK_Lab, details.googleAccountId);
      requireInput(
        !session.googleAccountId || session.googleAccountId === details.googleAccountId,
        "Practice email is unavailable.",
        409
      );
      // Keep partial setup recoverable without disabling local practice.
      await commit(details);
      google = googleOps({ ...details, id }, workspace, client, () => commit());
      if (session.googleAccountId) {
        await google.cleanup();
        workspace.resources = { forms: [], holds: [] };
        await commit();
      }
      await google.setup();
    }
    if (action === "setup") {
      if (google) await google.setup();
    } else if (action === "mail") handleReply(workspace, input);
    else if (action === "record") record(workspace, input);
    else if (["family", "note", "recruit", "outcome"].includes(action)) edit(workspace, input);
    else if (action === "send") {
      const visit = workspace.visits.find(v => v.id === input.visitId);
      requireInput(
        google && visit?.time && ["Confirmed", "Cancelled"].includes(visit.status),
        "Select a booked visit."
      );
      requireInput(visit.sent !== visit.time + visit.status, "Already sent for this appointment.", 409);
      await google.send(
        visit.familyId,
        "Appointment " + visit.status,
        "<p>Practice appointment " + visit.status + " · " + new Date(visit.time).toUTCString() + "</p>"
      );
      visit.sent = visit.time + visit.status;
    } else await book(workspace, input, google);
    if (emailOffer && workspace.awaiting) workspace.level = "full";
    syncInbox(workspace, input);
    if (!background || !workspace.awaiting) workspace.revision++;
    await commit(
      {
        lastError: null,
        level: workspace.level,
        ...(background
          ? {}
          : {
              status: "active",
              lastActivityAt: new Date(),
              expiresAt: new Date(Date.now() + lifetime)
            })
      },
      true
    );
  } catch (err) {
    const message = /google|account|reconnect|drive|folder/i.test(err.message)
      ? "Practice email is unavailable. Contact your trainer."
      : err.trainingError
      ? err.message
      : "Training operation failed. Check the connection and refresh before retrying.";
    // Keep every resource checkpoint, but discard uncommitted local edits.
    await locked(user, id, async (s, tx) => {
      const data = read(s);
      if (data.lease !== lease) return;
      // Setup never became a usable attempt. Release its owner in this
      // transaction and retain only the cleanup checkpoints, without credit.
      if (action === "setup") return release(s, data.workspace, tx);
      await persist(s, { workspace: data.workspace || null }, { lastError: message }, tx);
    });
    requireInput(false, message, err.trainingError ? err.status : 502);
  }
}

async function mutate(user, id, input) {
  requireInput(Number.isSafeInteger(id) && id > 0 && input.action !== "setup", conflict, 409);
  if (input.action === "reset" || input.action === "end") {
    const current = await db.trainingSession.findOne({ where: { FK_Personnel: user.id } });
    if (!current && input.action === "end") return status(user);
    if (input.action === "reset" && current?.operationId === input.operationId) return status(user);
  }
  await run(user, id, input);
  return status(user);
}

async function sweep() {
  const sessions = await db.trainingSession.findAll({
    where: { scenarioVersion: { [Op.in]: [1, 2] }, status: { [Op.ne]: "closed" } }
  });
  for (const s of sessions) {
    const data = read(s);
    const stalled = data.lease && data.until < Date.now();
    if (data.lease && !stalled) continue;
    const expired = +s.expiresAt <= Date.now();
    const interrupted =
      ["provisioning", "tearing_down"].includes(s.status) && Date.now() - s.updatedAt > leaseTime;
    const user = { id: s.FK_Personnel, FK_Lab: s.FK_Lab };
    try {
      if (s.scenarioVersion === 1 || expired || interrupted || s.status === "failed")
        await run(user, s.id, { action: "end" }, true);
      else if (stalled)
        await locked(user, s.id, async (row, tx) => {
          if (read(row).lease === data.lease)
            await persist(
              row,
              { workspace: data.workspace },
              { lastError: "Interrupted action. Check the practice calendar and inbox before retrying." },
              tx
            );
        });
      else if (s.level === "full" && data.workspace?.resources?.offer)
        await run(user, s.id, { action: "poll" }, true);
    } catch (err) {
      console.warn("Training maintenance failed for session", s.id, err.status || 500);
    }
  }
  await cleanup.drain(account, googleOps);
  await require("./verification").purge();
}
module.exports = { access, status, start, member, mutate, sweep };
