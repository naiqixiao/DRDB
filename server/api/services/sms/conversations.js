const { Op } = require("sequelize");
const model = require("../../models/DRDB");
const { normalizeCanadianPhone, maskPhone } = require("./phone");
const { inTransaction } = require("./suppression");
const { familiesWith } = require("./ingest");
const { getRequester } = require("../reengagementService");
const { positiveInt } = require("../communication/bookingContext");

// The queue of texts from parents. A lab sees only its own conversations. An unclear
// number is left for staff, who are told only that it was unclear, never which families fit.

const STATUSES = ["new", "in-progress", "waiting", "resolved"];
const OUTCOMES = ["appointment-updated", "answered", "no-action"];
const PAGE = 25;
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };

async function describe(rows) {
  const ids = key => [...new Set(rows.map(row => row[key]).filter(Boolean))];
  const phones = [...new Set(rows.map(row => row.phone))];
  const [families, people, blocks, senders] = await Promise.all([
    model.family.findAll({ where: { id: ids("familyId") }, attributes: ["id", "NamePrimary"] }),
    model.personnel.findAll({ where: { id: ids("assigneeId") }, attributes: ["id", "Name"] }),
    model.smsOptOut.findAll({ where: { activePhone: phones }, attributes: ["activePhone"] }),
    rows.some(row => row.channel === "whatsapp")
      ? model.whatsappSender.findAll({ where: { id: ids("senderId") }, attributes: ["id", "phoneNumberId"] }) : [],
  ]);
  const currentNumbers = new Map(senders.map(row => [row.id, row.phoneNumberId]));
  const family = new Map(families.map(row => [row.id, { id: row.id, name: row.NamePrimary }]));
  const person = new Map(people.map(row => [row.id, { id: row.id, name: row.Name }]));
  const blocked = new Set(blocks.map(row => row.activePhone));
  return rows.map(row => {
    const channel = row.channel || "sms";
    return {
      id: row.id, phone: channel === "whatsapp" && !row.phone ? null : maskPhone(row.phone), channel,
      replyUntil: channel === "whatsapp" && row.phone && row.lastInboundAt && row.lastInboundPhoneNumberId &&
        row.lastInboundPhoneNumberId === currentNumbers.get(row.senderId) ? new Date(+new Date(row.lastInboundAt) + 24 * 60 * 60 * 1000).toISOString() : null,
      status: row.status, outcome: row.outcome, scheduleId: row.scheduleId,
      family: family.get(row.familyId) || null, assignee: person.get(row.assigneeId) || null, blocked: blocked.has(row.phone),
      lastInboundAt: row.lastInboundAt, lastOutboundAt: row.lastOutboundAt, resolvedAt: row.resolvedAt,
    };
  });
}

async function list({ labId, view = "open", page = 1 }) {
  const where = { labId, lastInboundAt: { [Op.ne]: null }, status: view === "resolved" ? "resolved" : { [Op.ne]: "resolved" } };
  const { rows, count } = await model.smsConversation.findAndCountAll({ where, order: [["lastInboundAt", "DESC"], ["id", "DESC"]], limit: PAGE, offset: ((positiveInt(page) || 1) - 1) * PAGE });
  const waiting = await model.smsConversation.count({ where: { labId, status: "new", lastInboundAt: { [Op.ne]: null } } });
  // Shown while sending is off too: parents can still text the lab.
  const setUp = Boolean(await model.smsSender.count({ where: { labId } }) || await model.whatsappSender.count({ where: { labId } }));
  return { setUp, conversations: await describe(rows), total: count, pageSize: PAGE, waiting };
}

const members = ({ labId }) => model.personnel.findAll({
  where: { FK_Lab: labId, Retired: { [Op.not]: true }, Active: { [Op.not]: false } }, attributes: ["id", "Name"], order: [["Name", "ASC"]],
});

async function find(labId, id, transaction) {
  const row = await model.smsConversation.findOne({ where: { id: positiveInt(id), labId }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  return row || fail(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
}

async function read({ labId, id }) {
  const row = await find(labId, id);
  const messages = await model.smsMessage.findAll({
    where: { conversationId: row.id, labId }, order: [["id", "DESC"]], limit: 100,
    attributes: ["id", "direction", "type", "body", "state", "errorCode", "actorId", "createdAt"],
  });
  const people = await model.personnel.findAll({ where: { id: [...new Set(messages.map(m => m.actorId).filter(Boolean))] }, attributes: ["id", "Name"] });
  const names = new Map(people.map(person => [person.id, person.Name]));
  const [conversation] = await describe([row]);
  return {
    conversation,
    messages: messages.reverse().map(m => ({ id: m.id, direction: m.direction, type: m.type, body: m.body, state: m.state, errorCode: m.errorCode, by: names.get(m.actorId) || null, at: m.createdAt })),
  };
}

/** Link by hand. The family's own record must hold the number, so a guess cannot be saved. */
async function linkFamily({ conversation, familyId, scheduleId, labId, transaction }) {
  const family = await model.family.findOne({ where: { id: positiveInt(familyId), TrainingSet: false, TrainingSessionId: null }, attributes: ["id", "Phone", "CellPhone", "AssignedLab"], transaction });
  const holds = family && [family.Phone, family.CellPhone].some(value => normalizeCanadianPhone(String(value ?? "")) === conversation.phone);
  // One answer for every refusal, so it says nothing about another lab's family.
  if (!holds || (family.AssignedLab && Number(family.AssignedLab) !== Number(labId))) {
    fail(409, "NUMBER_NOT_ON_FAMILY", "That family cannot be linked. Check the family ID, and that this number is saved on the family.");
  }
  if (scheduleId == null) return { familyId: family.id, scheduleId: null };
  const schedule = await model.schedule.findOne({
    where: { id: positiveInt(scheduleId), FK_Family: family.id }, attributes: ["id"], transaction,
    include: [{ model: model.appointment, attributes: ["id"], include: [{ model: model.study, attributes: ["FK_Lab"] }] }],
  });
  if (!schedule?.Appointments.length || schedule.Appointments.some(a => Number(a.Study?.FK_Lab) !== Number(labId))) fail(409, "SCHEDULE_NOT_FOUND", "That visit does not belong to this family and lab.");
  return { familyId: family.id, scheduleId: schedule.id };
}

async function change({ labId, id, actorId, changes = {} }) {
  const { status, outcome, assigneeId, familyId, scheduleId, seenInboundAt } = changes;
  await inTransaction(null, async (transaction) => {
    const row = await find(labId, id, transaction);
    const next = {};
    if (assigneeId !== undefined) {
      const person = assigneeId === null ? null : await getRequester(positiveInt(assigneeId), transaction);
      if (assigneeId !== null && Number(person?.FK_Lab) !== Number(labId)) fail(400, "ASSIGNEE_NOT_FOUND", "Choose an active member of this lab.");
      next.assigneeId = person?.id ?? null;
    }
    if (familyId !== undefined) Object.assign(next, familyId === null ? { familyId: null, scheduleId: null } : await linkFamily({ conversation: row, familyId, scheduleId, labId, transaction }));
    if (status !== undefined) {
      if (!STATUSES.includes(status)) fail(400, "INVALID_STATUS", "Choose a status.");
      if (status === "resolved") {
        if (!OUTCOMES.includes(outcome)) fail(400, "OUTCOME_REQUIRED", "Choose how this was resolved.");
        // A text that arrived after the page was opened must be read first.
        if (+new Date(seenInboundAt || 0) !== +new Date(row.lastInboundAt || 0)) fail(409, "NEW_TEXT", "A new text arrived. Read it before resolving.");
        Object.assign(next, { outcome, resolvedAt: new Date(), resolvedBy: actorId });
      } else Object.assign(next, { outcome: null, resolvedAt: null, resolvedBy: null });
      next.status = status;
    }
    if (!Object.keys(next).length) fail(400, "NOTHING_TO_CHANGE", "Choose what to change.");
    await row.update(next, { transaction });
    // Only this conversation's unlinked texts follow; texts already sent keep their family.
    if (next.familyId) await model.smsMessage.update({ familyId: next.familyId, scheduleId: next.scheduleId }, { where: { conversationId: row.id, direction: "in", familyId: null }, transaction });
  });
  return read({ labId, id });
}

/** Staff checked an unclear message in the provider console. This never sends anything. */
async function settleUncertain({ labId, messageId, sent }) {
  if (typeof sent !== "boolean") fail(400, "ANSWER_REQUIRED", "Say whether the text was sent.");
  const [count] = await model.smsMessage.update(
    sent ? { state: "accepted", acceptedAt: new Date(), errorCode: "STAFF_CONFIRMED" } : { state: "failed", completedAt: new Date(), errorCode: "STAFF_NOT_SENT" },
    { where: { id: positiveInt(messageId), labId, direction: "out", state: "uncertain" } });
  if (!count) fail(409, "ALREADY_SETTLED", "This text is no longer unclear.");
  return { settled: true };
}

module.exports = { OUTCOMES, list, members, read, change, settleUncertain };
