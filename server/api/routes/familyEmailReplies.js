const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const { Op, literal } = require("sequelize");
const checkAuth = require("../middleware/check-auth");
const model = require("../models/DRDB");
const { enabled, checkReplies, resolveUncertainSend, uncertainSince } = require("../services/familyEmailTracking");
const { replyProvider, replyText, summarizeReply } = require("../services/aiReplyGuidance");
const { previewReply } = require("../services/familyReplyPreview");
const { getRequester } = require("../services/reengagementService");
const { findScheduleForLab } = require("../services/scheduleService");

const MANAGERS = ["Admin", "PI", "Lab manager"];
const PAGE = 25;

// Lab membership is the access boundary; DRDB has no study-level permissions.
router.use(checkAuth, asyncHandler(async (req, res, next) => {
  const user = await getRequester(req.userData.id);
  const labId = Number(req.query.lab ?? user?.FK_Lab);
  if (!user || (Number(user.FK_Lab) !== labId && user.Role !== "Admin")) {
    return res.status(403).json({ message: "An active member of this lab is required." });
  }
  if (!enabled(labId)) {
    return req.method === "GET" && req.path === "/" ? res.json({ enabled: false }) : res.status(404).json({ enabled: false });
  }
  req.replyUser = user;
  req.replyLab = labId;
  next();
}));

const outcomes = ["appointment-updated", "answered", "no-action"];

async function labMember(labId, id, transaction) {
  const person = await getRequester(id, transaction);
  return person && Number(person.FK_Lab) === labId ? person : null;
}

const views = {
  open: { kind: "parent", status: { [Op.notIn]: ["resolved", "linked"] } },
  other: { kind: { [Op.ne]: "parent" }, status: { [Op.notIn]: ["resolved", "linked"] } },
  resolved: { status: "resolved" },
};

// Check every study before exposing a booking, including mixed-lab schedules.
async function visibleBookings(labId, ids, transaction) {
  const bookings = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return bookings;
  const rows = await model.schedule.findAll({
    where: { id: unique }, transaction, attributes: ["id", "AppointmentTime", "Status", "Completed"],
    include: [
      { model: model.family, required: true, attributes: ["NamePrimary"], where: { TrainingSet: false } },
      { model: model.appointment, attributes: ["id"],
        include: [{ model: model.study, attributes: ["FK_Lab"] }] },
    ],
  });
  for (const row of rows) {
    if (row.Appointments.length && row.Appointments.every(a => Number(a.Study?.FK_Lab) === labId)) {
      bookings.set(row.id, row);
    }
  }
  return bookings;
}

const gmailUrl = reply => `https://mail.google.com/mail/u/${encodeURIComponent(reply.account)}/#all/${encodeURIComponent(reply.threadId)}`;

async function bookingIds(labId, replies) {
  const ids = replies.filter(reply => !reply.scheduleId && reply.sendId).map(reply => reply.sendId);
  const sends = ids.length ? await model.familyEmailSend.findAll({
    where: { labId, id: ids }, attributes: ["id", "scheduleId"],
  }) : [];
  const bySend = new Map(sends.map(send => [send.id, send.scheduleId]));
  return replies.map(reply => reply.scheduleId || bySend.get(reply.sendId));
}

// The booking list spans all pages of the reply queue.
async function openBookings(labId) {
  const replies = await model.familyEmailReply.findAll({
    where: { labId, ...views.open },
    attributes: ["id", "scheduleId", "sendId", "lastReplyAt", "receivedAt", "account", "threadId", "status"],
  });
  const ids = await bookingIds(labId, replies);
  const bookings = await visibleBookings(labId, ids);
  const latest = new Map();
  replies.forEach((reply, index) => {
    const booking = bookings.get(ids[index]);
    if (!booking) return;
    const lastReplyAt = reply.lastReplyAt || reply.receivedAt;
    const previous = latest.get(booking.id);
    if (previous && new Date(previous.lastReplyAt) >= new Date(lastReplyAt)) return;
    latest.set(booking.id, {
      id: reply.id, scheduleId: booking.id, family: booking.Family.NamePrimary,
      appointmentTime: booking.AppointmentTime, lastReplyAt, status: reply.status, gmailUrl: gmailUrl(reply),
    });
  });
  return [...latest.values()].sort((a, b) => new Date(b.lastReplyAt) - new Date(a.lastReplyAt));
}

async function uncertainSends(labId) {
  const sends = await model.familyEmailSend.findAll({
    where: { labId, state: "pending", createdAt: { [Op.lt]: uncertainSince() } },
    attributes: ["id", "recipient", "scheduleId", "familyId", "createdAt"],
    order: [["createdAt", "ASC"]], limit: 20,
  });
  const schedules = await visibleBookings(labId, sends.map(send => send.scheduleId));
  return sends.map(send => ({
    id: send.id, recipient: send.recipient, sentAt: send.createdAt, scheduleId: send.scheduleId,
    family: schedules.get(send.scheduleId)?.Family.NamePrimary,
    appointmentTime: schedules.get(send.scheduleId)?.AppointmentTime,
  }));
}

router.post("/check-replies", asyncHandler(async (req, res) => {
  res.json({ complete: await checkReplies(req.replyLab) });
}));

router.get("/", asyncHandler(async (req, res) => {
  const labId = req.replyLab;
  const where = Object.prototype.hasOwnProperty.call(views, req.query.view) ? views[req.query.view] : views.open;
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const [replies, mailboxes, pendingSends, otherCount] = await Promise.all([
    model.familyEmailReply.findAll({
      where: { labId, ...where },
      limit: PAGE + 1, offset, order: [["lastReplyAt", "DESC"], ["receivedAt", "DESC"], ["id", "DESC"]],
    }),
    model.familyEmailMailbox.findAll({
      where: { labId }, attributes: ["account", "lastSuccessAt", "syncError"],
      order: [["updatedAt", "DESC"]],
    }),
    uncertainSends(labId),
    model.familyEmailReply.count({ where: { labId, ...views.other } }),
  ]);
  const page = replies.slice(0, PAGE);
  const ids = await bookingIds(labId, page);
  const bookings = await visibleBookings(labId, ids);
  const people = await model.personnel.findAll({
    where: { id: page.map(reply => reply.assigneeId).filter(Boolean) }, attributes: ["id", "Name"],
  });
  const items = page.map((reply, index) => {
    const scheduleId = ids[index];
    const booking = bookings.get(scheduleId);
    return {
      id: reply.id, receivedAt: reply.receivedAt, lastReplyAt: reply.lastReplyAt || reply.receivedAt,
      status: reply.status, kind: reply.kind, followUp: reply.followUp,
      assigneeId: reply.assigneeId, assignee: people.find(person => person.id === reply.assigneeId)?.Name,
      ambiguous: !scheduleId, outcome: reply.outcome, family: booking?.Family.NamePrimary,
      scheduleId: booking?.id ?? null, appointmentTime: booking?.AppointmentTime,
      gmailUrl: gmailUrl(reply),
    };
  });
  res.json({
    bookings: await openBookings(labId),
    enabled: true, items, hasMore: replies.length > page.length, otherCount,
    mailboxes: mailboxes.map(row => ({ ...row.toJSON(), account: row.account || null })),
    pendingSends,
  });
}));

// Bookings whose latest tracked email bounced and is still unhandled in the queue.
router.get("/delivery-failures", asyncHandler(async (req, res) => {
  const labId = req.replyLab;
  const bounces = await model.familyEmailReply.findAll({
    where: { labId, ...views.other, kind: "bounce" },
    attributes: ["id", "sendId", "scheduleId", "receivedAt"],
  });
  const sends = await model.familyEmailSend.findAll({
    where: { labId, id: bounces.map(reply => reply.sendId).filter(Boolean) },
    attributes: ["id", "scheduleId"],
  });
  const latest = new Map();
  for (const reply of bounces) {
    const scheduleId = reply.scheduleId || sends.find(send => send.id === reply.sendId)?.scheduleId;
    if (!scheduleId) continue;
    const current = latest.get(scheduleId);
    if (!current || new Date(reply.receivedAt) > new Date(current.receivedAt)) {
      latest.set(scheduleId, { scheduleId, replyId: reply.id, receivedAt: reply.receivedAt });
    }
  }
  res.json([...latest.values()]);
}));

router.get("/members", asyncHandler(async (req, res) => {
  const members = await model.personnel.findAll({
    where: { FK_Lab: req.replyLab, Retired: false },
    attributes: ["id", "Name", "Active"], order: [["Name", "ASC"]],
  });
  res.json(members.filter(person => person.Active !== false && person.Active !== 0)
    .map(({ id, Name }) => ({ id, Name })));
}));

// Find a booking to link an ambiguous reply to, by family name or email.
router.get("/schedules", asyncHandler(async (req, res) => {
  const labId = req.replyLab;
  const term = String(req.query.q || "").trim().slice(0, 100);
  if (term.length < 2) return res.json([]);
  const like = { [Op.like]: `%${term.replace(/[\\%_]/g, "\\$&")}%` };
  const schedules = await model.schedule.findAll({
    // Apply the lab boundary before LIMIT so other labs cannot fill the page.
    // enabled() only accepts positive safe integer lab IDs.
    where: literal(`NOT EXISTS (SELECT 1 FROM Appointment a
      LEFT JOIN Study s ON s.id = a.FK_Study
      WHERE a.FK_Schedule = Schedule.id AND (s.FK_Lab IS NULL OR s.FK_Lab <> ${labId}))`),
    attributes: ["id", "AppointmentTime", "Status"],
    include: [
      {
        model: model.family, required: true, attributes: ["NamePrimary", "NameSecondary", "Email"],
        where: { TrainingSet: false, [Op.or]: [{ NamePrimary: like }, { NameSecondary: like }, { Email: like }] },
      },
      {
        model: model.appointment, required: true, attributes: ["id"],
        include: [{ model: model.study, required: true, attributes: ["StudyName", "FK_Lab"] }],
      },
    ],
    order: [["AppointmentTime", "DESC"], ["id", "DESC"]],
    limit: 40,
  });
  res.json(schedules
    .filter(row => row.Appointments.every(appointment => Number(appointment.Study.FK_Lab) === labId))
    .slice(0, 20)
    .map(row => ({
      id: row.id, status: row.Status, appointmentTime: row.AppointmentTime,
      family: row.Family.NamePrimary, email: row.Family.Email,
      studies: [...new Set(row.Appointments.map(appointment => appointment.Study.StudyName))],
    })));
}));

const loadPreview = asyncHandler(async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const labId = req.replyLab;
  const unavailable = () => res.status(404).json({ message: "This reply is no longer available. Refresh Family replies and try again." });
  const root = await model.familyEmailReply.findOne({
    where: { id: Number(req.params.id) || 0, labId, ...views.open },
  });
  if (!root) return unavailable();
  const [scheduleId] = await bookingIds(labId, [root]);
  const booking = scheduleId && (await visibleBookings(labId, [scheduleId])).get(scheduleId);
  if (!booking) return unavailable();

  // Additional replies in an open conversation are folded into the original row.
  const latest = await model.familyEmailReply.findOne({
    where: {
      labId, account: root.account, threadId: root.threadId, kind: "parent",
      [Op.or]: [{ id: root.id }, { parentId: root.id, status: "linked" }],
    },
    order: [["receivedAt", "DESC"], ["id", "DESC"]],
  });
  if (!latest?.messageId || (latest.scheduleId && latest.scheduleId !== scheduleId)) return unavailable();
  try {
    const preview = await previewReply(labId, latest);
    if (!preview) return unavailable();
    res.locals = { ...res.locals, preview, booking, replyId: latest.id };
  } catch (error) {
    if (error.response?.status === 404 || error.code === 404) return unavailable();
    return res.status(502).json({ message: "Could not load this message from Gmail. Try again or check the lab’s Google connection." });
  }
  next();
});

router.get("/:id/preview", loadPreview, (req, res) => {
  const { preview, replyId } = res.locals;
  res.json({ ...preview, replyId, aiProvider: replyText(preview) ? replyProvider() : null });
});

// Re-read the authorized message instead of accepting email text from the browser.
router.post("/:id/guidance", loadPreview, asyncHandler(async (req, res) => {
  const { preview, booking, replyId } = res.locals;
  if (replyProvider() === "groq" && req.body?.provider !== "groq") return res.sendStatus(204);
  if (req.body?.replyId !== replyId || req.body?.scheduleId !== booking.id) {
    return res.status(409).json({ message: "The reply or appointment changed. Reopen Preview." });
  }
  try {
    const result = await summarizeReply(req.replyLab, preview, booking);
    if (!result) return res.sendStatus(204);
    res.json(result);
  } catch {
    res.status(503).json({ message: "AI guidance is unavailable. Review the email directly." });
  }
}));

router.get("/:id/schedule", asyncHandler(async (req, res) => {
  const labId = req.replyLab;
  const reply = await model.familyEmailReply.findOne({ where: { labId, id: Number(req.params.id) || 0 } });
  const send = reply?.sendId && await model.familyEmailSend.findOne({ where: { labId, id: reply.sendId } });
  const scheduleId = reply?.scheduleId || send?.scheduleId;
  const schedule = scheduleId && await findScheduleForLab(scheduleId, labId);
  if (!schedule) return res.status(404).json({ message: "The linked appointment is unavailable." });
  res.json(schedule);
}));

// Staff decide on an outgoing email Gmail never confirmed.
router.post("/sends/:id", asyncHandler(async (req, res) => {
  const { action } = req.body;
  if (!["found", "not-sent"].includes(action)) return res.status(400).json({ message: "Choose Found in Sent mail or Not sent." });
  const changed = await resolveUncertainSend(req.replyLab, Number(req.params.id) || 0, action, req.replyUser.id);
  if (!changed) return res.status(409).json({ message: "This email was already verified. Refresh and try again." });
  res.sendStatus(204);
}));

router.patch("/:id", asyncHandler(async (req, res) => {
  const labId = req.replyLab;
  const actorId = req.replyUser.id;
  const manager = MANAGERS.includes(req.replyUser.Role);
  const { action, outcome } = req.body;
  const result = await model.sequelize.transaction(async transaction => {
    const reply = await model.familyEmailReply.findOne({
      where: { labId, id: Number(req.params.id) || 0 }, transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!reply) return 404;
    if (["resolved", "linked"].includes(reply.status)) return 409;
    if (req.body.lastReplyAt && Date.parse(req.body.lastReplyAt) !==
        new Date(reply.lastReplyAt || reply.receivedAt).getTime()) return 409;
    const owner = reply.assigneeId === actorId;
    let changes;
    let targetId;
    if (action === "claim" && !reply.assigneeId) {
      changes = { status: reply.status === "waiting" ? "waiting" : "in-progress", assigneeId: actorId };
    } else if (action === "release" && (owner || manager)) {
      changes = { status: reply.status === "waiting" ? "waiting" : "new", assigneeId: null };
    } else if (action === "assign" && manager) {
      targetId = Number(req.body.assigneeId);
      if (!Number.isSafeInteger(targetId) || !(await labMember(labId, targetId, transaction))) return 404;
      changes = { status: reply.status === "waiting" ? "waiting" : "in-progress", assigneeId: targetId };
    } else if (action === "link" && owner && !reply.sendId && !reply.scheduleId) {
      targetId = Number(req.body.scheduleId);
      if (!Number.isSafeInteger(targetId) || targetId < 1 ||
          !(await visibleBookings(labId, [targetId], transaction)).has(targetId)) return 404;
      changes = { scheduleId: targetId };
    } else if (action === "waiting" && owner) {
      changes = { status: "waiting" };
    } else if (action === "resolved" && owner && outcomes.includes(outcome) &&
               (outcome !== "appointment-updated" || reply.sendId || reply.scheduleId)) {
      changes = { status: "resolved", outcome };
    } else {
      return 409;
    }
    const [updated] = await model.familyEmailReply.update(changes, {
      where: { id: reply.id, labId, status: reply.status, assigneeId: reply.assigneeId }, transaction,
    });
    if (!updated) return 409;
    await model.familyEmailEvent.create({
      replyId: reply.id, actorId, action, outcome: changes.outcome, targetId,
    }, { transaction });
    return 204;
  });
  if (result === 409) return res.status(409).json({ message: "This reply changed or is assigned to another researcher. Refresh and try again." });
  if (result === 404) return res.status(404).json({ message: "That reply, person, or booking is unavailable in this lab." });
  res.sendStatus(result);
}));

module.exports = router;
