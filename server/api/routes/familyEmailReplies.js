const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const { body, validationResult } = require("express-validator");
const { Op, literal } = require("sequelize");
const checkAuth = require("../middleware/check-auth");
const model = require("../models/DRDB");
const { enabled, checkReplies, resolveUncertainSend, uncertainSince } = require("../services/familyEmailTracking");
const { replyProvider, replyText, summarizeReply } = require("../services/aiReplyGuidance");
const { canOffer } = require("../services/scheduleTimeOfferRules");
const { sendFamilyReply } = require("../services/sendFamilyReply");
const { previewReply, replySenders } = require("../services/familyReplyPreview");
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
  if (!(await enabled(labId))) {
    return req.method === "GET" && req.path === "/" ? res.json({ enabled: false }) : res.status(404).json({ enabled: false });
  }
  req.replyUser = user;
  req.replyLab = labId;
  next();
}));

const outcomes = ["appointment-updated", "answered", "no-action"];

// Opens the reply's thread in the lab mailbox that received it.
const gmailUrl = ({ account, threadId }) => account && threadId
  ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(threadId)}`
  : null;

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
async function visibleBookings(labId, ids, { transaction, contacts = false } = {}) {
  const bookings = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return bookings;
  const rows = await model.schedule.findAll({
    where: { id: unique }, transaction, lock: contacts && transaction?.LOCK.UPDATE, attributes: ["id", "AppointmentTime", "Status", "Completed", "ClosedBy", "StatusBeforeClosure"],
    include: [
      { model: model.family, required: true, attributes: contacts ? ["id", "NamePrimary", "Email", "Phone", "CellPhone"] : ["id", "NamePrimary"], where: { TrainingSet: false } },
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

async function bookingIds(labId, replies) {
  const ids = replies.filter(reply => !reply.scheduleId && reply.sendId).map(reply => reply.sendId);
  const sends = ids.length ? await model.familyEmailSend.findAll({
    where: { labId, id: ids }, attributes: ["id", "scheduleId"],
  }) : [];
  const bySend = new Map(sends.map(send => [send.id, send.scheduleId]));
  return replies.map(reply => reply.scheduleId || bySend.get(reply.sendId));
}

// Derive the wait from confirmed sends and current forms. Never manufacture
// a Gmail message or overwrite a researcher's manual assignment or outcome.
async function timeOfferActivity(labId) {
  const offers = await model.scheduleTimeOffer.findAll({
    where: { labId, ActiveScheduleId: { [Op.ne]: null }, status: ["active", "responded"] },
    attributes: ["id", "ActiveScheduleId", "status", "expiresAt", "respondedAt", "selectedSlotId", "preferredText"],
  });
  const current = new Map(offers.map(offer => [offer.ActiveScheduleId, offer]));
  if (!current.size) return [];
  const sends = await model.familyEmailSend.findAll({
    where: { labId, state: "sent", scheduleId: [...current.keys()], operationKey: { [Op.like]: "offer:%" } },
    attributes: ["id", "scheduleId", "operationKey", "actorId", "createdAt"],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
  });
  const latest = new Map();
  for (const send of sends) {
    const offer = current.get(send.scheduleId);
    if (offer && send.operationKey.startsWith(`offer:${offer.id}:`) && !latest.has(send.scheduleId))
      latest.set(send.scheduleId, send);
  }
  if (!latest.size) return [];
  const bookings = await visibleBookings(labId, [...latest.keys()]);
  const replies = await model.familyEmailReply.findAll({
    where: { labId, scheduleId: [...latest.keys()], kind: ["parent", "bounce"],
      receivedAt: { [Op.gte]: new Date(Math.min(...Array.from(latest.values(), s => +s.createdAt))) } },
    attributes: ["scheduleId", "receivedAt", "kind", "sendId"],
  });
  for (const reply of replies) {
    const send = latest.get(reply.scheduleId);
    if (send && current.get(reply.scheduleId).status === "active" &&
        reply.receivedAt >= send.createdAt && (reply.kind === "parent" || reply.sendId === send.id))
      latest.delete(reply.scheduleId);
  }
  const visible = Array.from(latest.values()).filter(send => bookings.has(send.scheduleId));
  const selected = visible.map(send => current.get(send.scheduleId))
    .filter(offer => offer.status === "responded" && offer.selectedSlotId);
  const slots = selected.length ? await model.scheduleTimeOfferSlot.findAll({
    where: { id: selected.map(offer => offer.selectedSlotId), offerId: selected.map(offer => offer.id) },
    attributes: ["id", "offerId", "label"],
  }) : [];
  const labels = new Map(slots.map(slot => [`${slot.offerId}:${slot.id}`, slot.label]));
  return visible.map(send => {
    const offer = current.get(send.scheduleId);
    return { scheduleId: send.scheduleId, family: bookings.get(send.scheduleId).Family.NamePrimary,
      sentAt: send.createdAt, senderId: send.actorId, expiresAt: offer.expiresAt,
      responded: offer.status === "responded",
      ...(offer.status === "responded" ? {
        respondedAt: offer.respondedAt,
        selected: Boolean(offer.selectedSlotId),
        chosenTime: labels.get(`${offer.id}:${offer.selectedSlotId}`) || null,
        preferredText: offer.preferredText || null,
      } : {}),
    };
  }).sort((a, b) => Number(b.responded) - Number(a.responded) ||
    (b.respondedAt || b.sentAt) - (a.respondedAt || a.sentAt));
}

// The booking list spans all pages of the reply queue.
async function openBookings(labId) {
  const replies = await model.familyEmailReply.findAll({
    where: { labId, ...views.open },
    attributes: ["id", "scheduleId", "sendId", "lastReplyAt", "receivedAt", "updatedAt", "assigneeId", "status", "account", "threadId"],
  });
  const ids = await bookingIds(labId, replies);
  const bookings = await visibleBookings(labId, ids);
  const latest = new Map();
  replies.forEach((reply, index) => {
    const booking = bookings.get(ids[index]);
    if (!booking) return;
    const lastReplyAt = reply.lastReplyAt || reply.receivedAt;
    const previous = latest.get(booking.id);
    if (previous) {
      const delta = new Date(lastReplyAt) - new Date(previous.lastReplyAt);
      if (delta < 0 || (delta === 0 && reply.id <= previous.id)) return;
    }
    latest.set(booking.id, {
      id: reply.id, scheduleId: booking.id, family: booking.Family.NamePrimary,
      appointmentTime: booking.AppointmentTime, lastReplyAt, updatedAt: reply.updatedAt, status: reply.status, assigneeId: reply.assigneeId ?? null,
      gmailUrl: gmailUrl(reply),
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

// Resolve only children folded into the displayed item, never later follow-ups.
async function pageSenders(labId, page, ids, bookings) {
  const roots = page.filter((row, index) => bookings.has(ids[index]) || (!row.scheduleId && !row.sendId));
  if (!roots.length) return new Map();
  const linked = await model.familyEmailReply.findAll({
    where: { labId, parentId: roots.map(row => row.id), status: "linked" },
    order: [["receivedAt", "DESC"], ["id", "DESC"]],
  });
  const latest = new Map(roots.map(row => [row.id, row]));
  for (const child of linked) {
    const current = latest.get(child.parentId);
    if (!current || current.account !== child.account || current.threadId !== child.threadId || current.kind !== child.kind) continue;
    const delta = new Date(child.receivedAt) - new Date(current.receivedAt);
    if (delta > 0 || (delta === 0 && child.id > current.id)) latest.set(child.parentId, child);
  }
  const messages = page.map((root, index) => {
    const row = latest.get(root.id);
    return row?.scheduleId && row.scheduleId !== ids[index] ? null : row;
  });
  const senders = await replySenders(labId, messages.filter(Boolean));
  return new Map(page.map((root, index) => [root.id, senders.get(messages[index]?.id)]));
}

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
  const bookings = await visibleBookings(labId, ids, { contacts: true });
  const senders = req.query.includeSenders === "true" ? await pageSenders(labId, page, ids, bookings) : new Map();
  // The latest-replies table spans all pages of the queue.
  const latest = await openBookings(labId);
  const timeOffers = await timeOfferActivity(labId);
  const bySchedule = new Map(timeOffers.map(offer => [offer.scheduleId, offer]));
  function displayStatus(reply, scheduleId) {
    const offer = bySchedule.get(scheduleId);
    if (reply.status !== "in-progress" || !offer || offer.senderId !== reply.assigneeId ||
        reply.updatedAt > offer.sentAt || (reply.lastReplyAt || reply.receivedAt) > offer.sentAt) return reply.status;
    return offer.responded ? "new" : "waiting";
  }
  const assigneeIds = [...new Set([...page, ...latest].map(reply => reply.assigneeId).filter(Boolean))];
  const people = await model.personnel.findAll({
    where: { id: assigneeIds, FK_Lab: labId }, attributes: ["id", "Name"],
  });
  const names = new Map(people.map(person => [person.id, person.Name]));
  const items = page.map((reply, index) => {
    const scheduleId = ids[index];
    const booking = bookings.get(scheduleId);
    return {
      id: reply.id, receivedAt: reply.receivedAt, lastReplyAt: reply.lastReplyAt || reply.receivedAt,
      status: reply.kind === "parent" ? displayStatus(reply, booking?.id) : reply.status, kind: reply.kind, followUp: reply.followUp,
      assigneeId: reply.assigneeId, assignee: names.get(reply.assigneeId),
      ambiguous: !scheduleId, outcome: reply.outcome, family: booking?.Family.NamePrimary,
      familyId: booking?.Family.id, savedEmail: booking ? booking.Family.Email ?? null : undefined,
      senderEmail: senders.get(reply.id), phone: booking?.Family.Phone, cellPhone: booking?.Family.CellPhone,
      scheduleId: booking?.id ?? null, appointmentTime: booking?.AppointmentTime,
      gmailUrl: gmailUrl(reply),
    };
  });
  res.json({
    timeOffers,
    bookings: latest.map(row => ({ ...row, status: displayStatus(row, row.scheduleId), assignee: names.get(row.assigneeId) })),
    emailUpdatesDisabled: process.env.DEMO_GOOGLE === "real",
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

function latestReply(labId, root, transaction) {
  // Only linked children belong to this row. A later follow-up after
  // resolution starts a new row, even when Gmail reuses the thread.
  return model.familyEmailReply.findOne({
    transaction,
    where: {
      labId, account: root.account, threadId: root.threadId, kind: root.kind,
      [Op.or]: [{ id: root.id }, { parentId: root.id, status: "linked" }],
    },
    order: [["receivedAt", "DESC"], ["id", "DESC"]],
  });
}

router.patch("/:id/family-email",
  body("senderEmail").isString().bail().isEmail().isLength({ max: 40 }),
  asyncHandler(async (req, res) => {
    if (process.env.DEMO_GOOGLE === "real") {
      return res.status(403).json({ message: "This demo can only use the family address selected during setup." });
    }
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ message: "Use a valid sender address of up to 40 characters." });
    }
    const labId = req.replyLab;
    const { familyId, scheduleId, savedEmail, senderEmail } = req.body;
    const where = { id: Number(req.params.id) || 0, labId, kind: "parent", status: { [Op.ne]: "linked" } };
    const root = await model.familyEmailReply.findOne({ where });
    const changed = () => res.status(409).json({ message: "The reply, appointment or saved address changed. Refresh Family replies and review both addresses again." });
    if (!root || root.kind !== "parent" || !scheduleId || (await bookingIds(labId, [root]))[0] !== scheduleId) return changed();
    const latest = await latestReply(labId, root);
    if (!latest?.messageId || (latest.scheduleId && latest.scheduleId !== scheduleId)) return changed();
    // Verify the proposed address against Gmail before taking database locks.
    const sender = (await replySenders(labId, [latest], { refresh: true })).get(latest.id);
    if (!sender) return res.status(502).json({ message: "Could not verify the sender with Gmail. Try again." });
    if (sender !== senderEmail || sender.toLowerCase() === String(savedEmail || "").trim().toLowerCase()) return changed();

    const saved = await model.sequelize.transaction(async transaction => {
      const locked = await model.familyEmailReply.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
      if (!locked || locked.scheduleId !== root.scheduleId || locked.sendId !== root.sendId ||
          (await latestReply(labId, locked, transaction))?.id !== latest.id) return false;
      const booking = (await visibleBookings(labId, [scheduleId], { transaction, contacts: true })).get(scheduleId);
      if (!booking || booking.Family.id !== familyId || booking.Family.Email !== savedEmail) return false;
      const [count] = await model.family.update({ Email: sender }, {
        where: { id: familyId, Email: savedEmail, TrainingSet: false }, transaction,
      });
      if (!count) return false;
      await model.familyEmailEvent.create({
        replyId: root.id, actorId: req.replyUser.id, action: "family-email-updated", targetId: familyId,
      }, { transaction });
      return true;
    });
    if (!saved) return changed();
    res.sendStatus(204);
  })
);

const loadPreview = asyncHandler(async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const labId = req.replyLab;
  const unavailable = message => res.status(404).json({ message });
  const root = await model.familyEmailReply.findOne({
    where: { id: Number(req.params.id) || 0, labId, status: { [Op.ne]: "linked" } },
  });
  if (!root) return unavailable("This item is no longer in the lab’s reply queue. Refresh Family replies.");
  const [scheduleId] = await bookingIds(labId, [root]);
  const booking = scheduleId && (await visibleBookings(labId, [scheduleId])).get(scheduleId);
  // An unmatched queue entry can be read before staff link it. Never treat
  // an inaccessible or deleted booking as an unmatched message.
  if (!booking && (root.scheduleId || root.sendId)) {
    return unavailable("The linked appointment is unavailable to this lab. Check the appointment before previewing this reply.");
  }

  const latest = await latestReply(labId, root);
  if (!latest?.messageId) return unavailable("The reply is missing its Gmail message reference.");
  if (latest.scheduleId && latest.scheduleId !== scheduleId) {
    return unavailable("This reply is linked to a different appointment. Refresh Family replies.");
  }
  try {
    const context = {};
    const preview = await previewReply(labId, latest, context);
    if (!preview) return unavailable("Gmail did not return the expected incoming message for this conversation.");
    res.locals = { ...res.locals, ...context, root, preview, booking, originalSendId: latest.sendId, replyId: latest.id, kind: root.kind, resolved: root.status === "resolved" };
  } catch (error) {
    if (error.code === "REPLY_MAILBOX_MISMATCH") {
      return unavailable("This reply belongs to a different Gmail account. Check the lab’s Google connection in Settings.");
    }
    if (Number(error.response?.status || error.code) === 404) {
      return unavailable("Gmail could not find this specific message in the connected mailbox.");
    }
    return res.status(502).json({ message: "Could not load this message from Gmail. Try again or check the lab’s Google connection." });
  }
  next();
});

router.get("/:id/preview", loadPreview, (req, res) => {
  const { preview, replyId, envelope, root, booking, resolved } = res.locals;
  const compose = envelope && booking && root.kind === "parent" && !resolved ? {
    recipient: envelope.recipient, differentRecipient: envelope.differentRecipient, subject: envelope.subject, from: root.account,
    assigneeId: root.assigneeId ?? null, scheduleId: booking.id, canOffer: canOffer(booking),
  } : null;
  res.json({ ...preview, replyId, compose, aiProvider: replyText(preview) ? replyProvider() : null });
});

router.post("/:id/reply", loadPreview, asyncHandler(async (req, res) => {
  const { root, envelope, booking, replyId, resolved } = res.locals;
  const { text, afterSend, recipient, timeOfferId } = req.body || {};
  if (timeOfferId != null && (!Number.isSafeInteger(timeOfferId) || timeOfferId < 1 ||
      !canOffer(booking) || afterSend !== "waiting")) {
    return res.status(409).json({ message: "This booking cannot accept the time offer. Review the appointment before sending." });
  }
  if (typeof text !== "string" || (!text.trim() && !timeOfferId) || text.length > 10000 ||
      !["in-progress", "waiting", "answered"].includes(afterSend)) {
    return res.status(400).json({ message: "Enter a reply of up to 10,000 characters and choose a follow-up status." });
  }
  if (resolved || root.kind !== "parent" || !booking || !envelope ||
      root.assigneeId !== req.replyUser.id || replyId !== req.body.replyId ||
      booking.id !== req.body.scheduleId || recipient !== envelope.recipient) {
    return res.status(409).json({ message: "Verify the assignment, appointment and recipient. Reopen the preview before sending." });
  }
  try {
    const updated = await sendFamilyReply(res.locals, req.replyUser.id, text.trim(), afterSend, latestReply, timeOfferId);
    res.json({ sent: true, updated });
  } catch (error) {
    if (error.code === "REPLY_CONFLICT") return res.status(409).json({ message: error.message });
    const uncertain = error.code === "EMAIL_ACCEPTANCE_UNCERTAIN";
    res.status(502).json({ message: uncertain ? error.message : "Could not send this reply. Check the lab’s Gmail connection." });
  }
}));

// Re-read the authorized message instead of accepting email text from the browser.
router.post("/:id/guidance", loadPreview, asyncHandler(async (req, res) => {
  const { preview, booking, replyId } = res.locals;
  if (replyProvider() === "groq" && req.body?.provider !== "groq") return res.sendStatus(204);
  if (req.body?.replyId !== replyId || req.body?.scheduleId !== (booking?.id ?? null)) {
    return res.status(409).json({ message: "The reply or appointment changed. Reopen Preview." });
  }
  try {
    const result = await summarizeReply(req.replyLab, preview, booking, {
      kind: res.locals.kind, resolved: res.locals.resolved,
    });
    if (!result) return res.sendStatus(204);
    res.json(result);
  } catch {
    res.status(503).json({ message: "AI guidance is unavailable. Review the email directly." });
  }
}));

router.get("/offers/:scheduleId/schedule", asyncHandler(async (req, res) => {
  const id = Number(req.params.scheduleId);
  const schedule = Number.isSafeInteger(id) && await findScheduleForLab(id, req.replyLab);
  if (!schedule) return res.status(404).json({ message: "The appointment is unavailable." });
  res.json(schedule);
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
    if (req.body.previousAssigneeId !== undefined &&
        req.body.previousAssigneeId !== (reply.assigneeId ?? null)) return 409;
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
          !(await visibleBookings(labId, [targetId], { transaction })).has(targetId)) return 404;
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
