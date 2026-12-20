const { createHash, randomUUID } = require("crypto");
const { Op } = require("sequelize");
const model = require("../models/DRDB");
const { sendLabEmail } = require("../utils/emailUtil");
const { timeOfferEmail } = require("./timeOfferEmail");
const { escapeHtml } = require("../utils/emailLayout");

const conflict = message => Object.assign(new Error(message), { code: "REPLY_CONFLICT" });

async function sendFamilyReply({ root, booking, replyId, envelope, auth, originalSendId }, actorId, text, afterSend, latestReply, timeOfferId) {
  const { labId, account } = root;
  const lab = await model.lab.findByPk(labId);
  const prefix = `reply:${labId}:${replyId}:`;
  const operationKey = (timeOfferId ? `offer:${timeOfferId}:` : "") + prefix + createHash("sha256").update(text).digest("hex");
  let send;

  async function loadBlock(transaction) {
    const offer = await model.scheduleTimeOffer.findOne({
      where: { id: timeOfferId, labId, FK_Schedule: booking.id, ActiveScheduleId: booking.id,
        status: "active", formState: "open", expiresAt: { [Op.gt]: new Date() } },
      include: [{ model: model.scheduleTimeOfferSlot, as: "Slots", attributes: ["startAt"] }],
      transaction, lock: Boolean(transaction),
    });
    const html = offer?.Slots?.length && offer.Slots.every(slot => +slot.startAt > Date.now()) &&
      timeOfferEmail(offer);
    if (!html) throw conflict("These times are no longer available. Reopen Offer times before sending.");
    return html;
  }
  const block = timeOfferId ? await loadBlock() : "";

  // Lock only around the database operations. Never hold a lock across Gmail I/O.
  async function current(transaction) {
    const row = await model.familyEmailReply.findOne({
      where: { id: root.id, labId }, transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!row || row.kind !== "parent" || row.assigneeId !== actorId ||
        row.status !== root.status || row.scheduleId !== root.scheduleId ||
        row.sendId !== root.sendId || (await latestReply(labId, row, transaction))?.id !== replyId) return null;
    return row;
  }

  async function reserve() {
    return model.sequelize.transaction(async transaction => {
      if (timeOfferId && await loadBlock(transaction) !== block)
        throw conflict("The offer changed. Reopen Offer times before sending.");
      if (!await current(transaction)) throw conflict("This conversation changed. Reopen the preview before sending.");
      const existing = await model.familyEmailSend.findOne({
        where: { labId, scheduleId: booking.id, [Op.or]: [
          { operationKey }, { operationKey: { [Op.like]: prefix + "%" }, state: "pending" },
          { operationKey: { [Op.like]: "offer:%:" + prefix + "%" }, state: "pending" },
        ] },
        transaction,
      });
      if (existing) throw conflict(existing.state === "sent"
        ? "This exact reply was already sent." : "Another send is pending. Check Sent mail before trying again.");
      send = await model.familyEmailSend.create({
        labId, account, actorId, operationKey, recipient: envelope.recipient.toLowerCase(),
        reference: `<${randomUUID()}@${account.split("@").pop()}>`,
        scheduleId: booking.id, familyId: booking.Family.id,
        appointmentIds: booking.Appointments.map(row => row.id),
      }, { transaction });
      return send;
    });
  }

  await sendLabEmail(auth, {
    lab, from: `${lab.LabName} <${account}>`, to: envelope.recipient, subject: envelope.subject,
    htmlBody: escapeHtml(text).replace(/\r?\n/g, "<br>") + block, reply: { ...envelope, reserve },
    // A reply stays in the conversation of the message it answers and never changes the current one.
    afterAccept: ({ data, account: sender, send: sent }) => require("./scheduleEmailService").recordReply({
      originalSendId, labId, scheduleId: booking.id, account: sender, threadId: envelope.threadId, result: data,
      subject: envelope.subject, actorId, familyEmailSendId: sent?.id,
    }),
  });

  // Once Gmail accepts the email, a queue conflict must never invite a resend.
  try {
    return await model.sequelize.transaction(async transaction => {
      const row = await current(transaction);
      const changes = afterSend === "answered" ? { status: "resolved", outcome: "answered" }
        : { status: afterSend };
      // The existing offer queue derives Waiting/New from the active form.
      // Preserve the previous action timestamp so a form reply can lift the wait.
      if (row && timeOfferId) await row.update({ status: "in-progress" }, { transaction, silent: true });
      else if (row) await row.update(changes, { transaction });
      await model.familyEmailEvent.create({
        replyId: root.id, actorId, action: "reply-sent", targetId: send.id,
        outcome: row ? afterSend : null,
      }, { transaction });
      return Boolean(row);
    });
  } catch (error) {
    console.warn("Reply sent but queue update failed", root.id, error.name);
    return false;
  }
}

module.exports = { sendFamilyReply };
