const { randomUUID } = require("crypto");
const { Op, UniqueConstraintError } = require("sequelize");
const { google } = require("googleapis");
const model = require("../models/DRDB");
const operationsSettings = require("./operationsSettings");

const RESCAN_DAYS = 60;
const UNCERTAIN_AFTER_MS = 60 * 60 * 1000;
const LEASE_MS = 15 * 60 * 1000;

// Opted-in labs come from Settings (SystemSetting) when saved, otherwise
// from the FAMILY_EMAIL_TRACKING_LABS environment variable.
const enabledLabs = () => operationsSettings.getFamilyEmailTrackingLabIds();
const enabled = async labId => (await enabledLabs()).includes(Number(labId));
const address = value => (value?.match(/<([^<>]+)>\s*$/)?.[1] || value || "").trim().toLowerCase();
const headers = message => Object.fromEntries(
  (message.payload?.headers || []).map(({ name, value }) => [name.toLowerCase(), value])
);
const mailboxAddress = async gmail => (await gmail.users.getProfile({ userId: "me" })).data.emailAddress.toLowerCase();
const gmailFor = labId => {
  const { getLabOAuth2Client } = require("../utils/emailUtil");
  return google.gmail({ version: "v1", auth: getLabOAuth2Client(labId) });
};

async function prepareSend(gmail, labId, { recipient, appointmentIds, actorId, reminderTime, bookingGeneration, timeOfferId, reference: presetReference }) {
  if (!(await enabled(labId)) || !appointmentIds?.length) return null;
  const appointments = await model.appointment.findAll({
    where: { id: appointmentIds },
    include: [{ model: model.study, required: true, where: { FK_Lab: labId } },
      { model: model.family, required: true, where: { TrainingSet: false } }],
  });
  const first = appointments[0];
  if (!first || appointments.length !== new Set(appointmentIds).size || !first.FK_Schedule ||
      appointments.some(row => row.FK_Family !== first.FK_Family)) return null;
  const scheduleId = appointments.every(row => row.FK_Schedule === first.FK_Schedule) ? first.FK_Schedule : null;

  const account = await mailboxAddress(gmail);
  // A conversation reserves its Message-ID first, so the tracking row and the conversation anchor share it.
  const reference = presetReference || `<${randomUUID()}@${account.split("@").pop()}>`;
  const defaults = {
    labId, account, reference, recipient: address(recipient), appointmentIds,
    familyId: first.FK_Family, scheduleId, actorId,
  };
  // Each resend is its own tracked send under a distinct operation key. Resends of one offer
  // continue the same Gmail thread when the schedule's conversation does.
  if (timeOfferId && scheduleId) {
    const offer = await model.scheduleTimeOffer.findOne({
      where: { id: timeOfferId, labId, ActiveScheduleId: scheduleId, status: "active" },
      attributes: ["id"],
    });
    if (offer) defaults.operationKey = `offer:${offer.id}:${randomUUID()}`;
  }
  if (!reminderTime || !scheduleId) return { send: await model.familyEmailSend.create(defaults) };

  const legacyKey = `reminder:${labId}:${scheduleId}:${new Date(reminderTime).getTime()}`;
  // Existing installations start at generation zero. Respect unversioned sends
  // for that booking, including in-flight reminders during rollout.
  const operationKey = bookingGeneration ? legacyKey + ":g" + bookingGeneration : legacyKey;
  if (bookingGeneration) {
    const legacy = await model.familyEmailSend.findOne({ where: { operationKey: legacyKey } });
    if (legacy) {
      const indexed = await model.scheduleEmailMessage.findOne({ where: { familyEmailSendId: legacy.id },
        include: [{ model: model.scheduleEmailThread, as: "Thread" }] });
      if (!indexed || indexed.Thread?.bookingGeneration === bookingGeneration) {
        if (legacy.state === "sent") return { alreadySent: legacy };
        throw Object.assign(new Error("Previous reminder pending verification."), { code: "REMINDER_PENDING_VERIFICATION" });
      }
    }
  }
  const [send, created] = await model.familyEmailSend.findOrCreate({ where: { operationKey }, defaults });
  if (created) return { send };
  if (send.state === "sent") return { alreadySent: send };
  const error = new Error("Gmail acceptance for this reminder is pending verification.");
  error.code = "REMINDER_PENDING_VERIFICATION";
  throw error;
}

// Gmail can replace the Message-ID DRDB set, so store the one it actually kept.
async function storedMessageId(gmail, messageId) {
  const { data } = await gmail.users.messages.get({
    userId: "me", id: messageId, format: "metadata", metadataHeaders: ["Message-ID"],
  });
  return headers(data)["message-id"] || "";
}

async function recordSentReference(gmail, send) {
  try {
    await send.update({ sentReference: await storedMessageId(gmail, send.messageId) });
  } catch (error) {
    if (Number(error.code) === 404) await send.update({ sentReference: "" });
    else console.warn("Could not read the stored Message-ID for send", send.id, error.code || error.name);
  }
}

async function accept(send, message, gmail) {
  await send.update({ state: "sent", messageId: message.id, threadId: message.threadId });
  if (gmail) await recordSentReference(gmail, send);
}

async function findInSent(gmail, send) {
  const { data } = await gmail.users.messages.list({
    userId: "me", q: `in:sent rfc822msgid:${send.reference.slice(1, -1)}`, maxResults: 2,
  });
  if (data.messages?.length === 1) return data.messages[0];
  // Gmail can rewrite Message-ID. A nearby timestamp alone never proves delivery.
  const start = Math.floor(new Date(send.createdAt).getTime() / 1000);
  if (!Number.isFinite(start)) return null;
  let pageToken;
  do {
    const nearby = await gmail.users.messages.list({
      userId: "me", q: `in:sent after:${start - 60} before:${start + 600}`, maxResults: 25,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const candidate of nearby.data.messages || []) {
      const { data: message } = await gmail.users.messages.get({
        userId: "me", id: candidate.id, format: "metadata", metadataHeaders: ["X-DRDB-Reference"],
      });
      if (headers(message)["x-drdb-reference"] === send.reference) return candidate;
    }
    pageToken = nearby.data.nextPageToken;
  } while (pageToken);
  return null;
}

async function reconcile(gmail, scope) {
  const pending = await model.familyEmailSend.findAll({ where: { ...scope, state: "pending" } });
  for (const send of pending) {
    const message = await findInSent(gmail, send);
    if (message) await model.familyEmailSend.update({
      state: "sent", messageId: message.id, threadId: message.threadId,
    }, { where: { id: send.id, state: "pending" } });
  }
  const missing = await model.familyEmailSend.findAll({
    where: { ...scope, state: "sent", sentReference: null, messageId: { [Op.ne]: null } }, limit: 50,
  });
  for (const send of missing) await recordSentReference(gmail, send);
}

const uncertainSince = () => new Date(Date.now() - UNCERTAIN_AFTER_MS);

// Staff decision on a send Gmail never confirmed. Returns false when it changed meanwhile.
async function resolveUncertainSend(labId, sendId, action, actorId) {
  const send = await model.familyEmailSend.findOne({
    where: { labId, id: sendId, state: "pending", createdAt: { [Op.lt]: uncertainSince() } },
  });
  if (!send) return false;
  const where = { id: send.id, state: "pending" };
  if (action === "not-sent") {
    // Clearing the reminder key lets the reminder job send it again.
    const [updated] = await model.familyEmailSend.update({ state: "failed", operationKey: null, resolvedBy: actorId }, { where });
    return updated > 0;
  }
  let message = null;
  try {
    const gmail = gmailFor(labId);
    if (await mailboxAddress(gmail) === send.account) message = await findInSent(gmail, send);
  } catch (error) {
    console.warn("Could not search Sent mail for send", send.id, error.code || error.name);
  }
  // Without the Gmail message, replies to it are handled in the mailbox.
  const [updated] = await model.familyEmailSend.update({
    state: "sent", resolvedBy: actorId,
    ...(message ? { messageId: message.id, threadId: message.threadId } : {}),
  }, { where });
  return updated > 0;
}

function classify(message, sender, metadata) {
  if (message.labelIds?.some(label => ["SENT", "DRAFT"].includes(label))) return null;
  if (/mailer-daemon|postmaster/i.test(sender) ||
      /report-type\s*=\s*"?delivery-status/i.test(metadata["content-type"] || "")) return "bounce";
  if (metadata["auto-submitted"] && metadata["auto-submitted"].toLowerCase() !== "no") return "automatic";
  return "parent";
}

function matchSend(candidates, sender, metadata, kind) {
  // Direct replies take precedence over the older messages in References.
  let pool = candidates;
  for (const header of [metadata["in-reply-to"], metadata.references]) {
    const refs = header?.match(/<[^>]+>/g) || [];
    const exact = candidates.filter(send => refs.includes(send.reference) ||
      (send.sentReference && refs.includes(send.sentReference)));
    if (exact.length) {
      pool = exact;
      break;
    }
  }
  // A sender alone cannot disambiguate bookings in a shared thread.
  const contexts = new Set(pool.map(send => `${send.familyId}:${send.scheduleId}`));
  if (contexts.size !== 1 || !pool[0].scheduleId) return null;
  return pool.find(send => kind !== "parent" || (sender && send.recipient === sender))?.id ?? null;
}

// A later parent reply joins the conversation's open item instead of opening another.
async function recordReply(scope, threadId, values) {
  return model.sequelize.transaction(async transaction => {
    const options = { transaction };
    // Unmatched messages need individual review, even in a previously linked thread.
    const earlier = values.kind === "parent" && values.sendId && await model.familyEmailReply.findOne({
      where: { ...scope, threadId, kind: "parent", status: { [Op.ne]: "linked" },
        [Op.or]: [{ sendId: values.sendId }, ...(values.scheduleId ? [{ scheduleId: values.scheduleId }] : [])] },
      order: [["id", "DESC"]], transaction, lock: transaction.LOCK.UPDATE,
    });
    const open = earlier && earlier.status !== "resolved";
    let reply;
    try {
      reply = await model.familyEmailReply.create({
        ...scope, threadId, ...values, lastReplyAt: values.receivedAt,
        ...(earlier ? { parentId: earlier.id } : {}),
        ...(open ? { status: "linked" } : { followUp: Boolean(earlier) }),
      }, options);
    } catch (error) {
      if (error instanceof UniqueConstraintError) return;
      throw error;
    }
    if (!open) return;
    const newer = !earlier.lastReplyAt || values.receivedAt >= earlier.lastReplyAt;
    if (newer) await earlier.update({
      lastReplyAt: values.receivedAt, ...(earlier.status === "waiting" ? { status: "new" } : {}),
    }, options);
    await model.familyEmailEvent.create({ replyId: earlier.id, action: "parent-replied", targetId: reply.id }, options);
  });
}

async function scanThread(gmail, scope, threadId) {
  const sends = await model.familyEmailSend.findAll({
    where: { ...scope, threadId }, order: [["id", "DESC"]],
  });
  if (!sends.length) return;
  let data;
  try {
    ({ data } = await gmail.users.threads.get({
      userId: "me", id: threadId, format: "metadata",
      metadataHeaders: ["From", "In-Reply-To", "References", "Auto-Submitted", "Content-Type"],
    }));
  } catch (error) {
    if (Number(error.code) === 404) return;
    throw error;
  }
  const known = new Set((await model.familyEmailReply.findAll({
    where: { ...scope, threadId }, attributes: ["messageId"],
  })).map(reply => reply.messageId));
  for (const message of data.messages || []) {
    if (known.has(message.id) || sends.some(send => send.messageId === message.id)) continue;
    const metadata = headers(message);
    const sender = address(metadata.from);
    const kind = classify(message, sender, metadata);
    const receivedAt = new Date(Number(message.internalDate));
    const candidates = sends.filter(send => receivedAt >= send.createdAt);
    if (!kind || !candidates.length) continue;
    const sendId = matchSend(candidates, sender, metadata, kind);
    await recordReply(scope, threadId, {
      messageId: message.id, receivedAt, kind, sendId,
      scheduleId: candidates.find(send => send.id === sendId)?.scheduleId ?? null,
    });
  }
}

async function changedThreads(gmail, cursor) {
  const threads = new Set();
  let pageToken;
  try {
    do {
      const { data } = await gmail.users.history.list({
        userId: "me", startHistoryId: cursor, historyTypes: ["messageAdded"], pageToken,
      });
      for (const entry of data.history || []) {
        for (const { message } of entry.messagesAdded || []) threads.add(message.threadId);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
  } catch (error) {
    if (Number(error.code) === 404) return null;
    throw error;
  }
  return threads;
}

// Without a usable cursor, rescan only recent threads plus any never scanned.
function threadsToScan(scope, changed) {
  const recent = changed
    ? { threadId: [...changed] }
    : { createdAt: { [Op.gte]: new Date(Date.now() - RESCAN_DAYS * 24 * 60 * 60 * 1000) } };
  return model.familyEmailSend.findAll({
    where: { ...scope, threadId: { [Op.ne]: null }, [Op.or]: [recent, { initialScanAt: null }] },
    attributes: ["id", "threadId", "initialScanAt"],
  });
}

async function syncLab(labId) {
  const gmail = gmailFor(labId);
  const { data: profile } = await gmail.users.getProfile({ userId: "me" });
  const scope = { labId, account: profile.emailAddress.toLowerCase() };
  const [mailbox] = await model.familyEmailMailbox.findOrCreate({ where: scope });
  // The placeholder row only exists to show a failure before the mailbox was known.
  await model.familyEmailMailbox.destroy({ where: { labId, account: "" } });
  const lease = randomUUID();
  const [claimed] = await model.familyEmailMailbox.update({
    lease, leaseUntil: new Date(Date.now() + LEASE_MS),
  }, { where: { id: mailbox.id, [Op.or]: [{ leaseUntil: null }, { leaseUntil: { [Op.lt]: new Date() } }] } });
  if (!claimed) return false;
  const owner = { where: { id: mailbox.id, lease } };
  try {
    await mailbox.reload();
    // A readable profile alone does not establish message access on an empty first run.
    if (!mailbox.historyId) await gmail.users.messages.list({ userId: "me", maxResults: 1, fields: "messages/id" });
    await reconcile(gmail, scope);
    const changed = mailbox.historyId ? await changedThreads(gmail, mailbox.historyId) : null;
    const tracked = await threadsToScan(scope, changed);
    for (const threadId of new Set(tracked.map(send => send.threadId))) {
      const [renewed] = await model.familyEmailMailbox.update({
        leaseUntil: new Date(Date.now() + LEASE_MS),
      }, owner);
      // DATETIME can round two consecutive renewals to the same second.
      if (!renewed && !(await model.familyEmailMailbox.count(owner))) return false;
      await scanThread(gmail, scope, threadId);
      await model.familyEmailSend.update({ initialScanAt: new Date() }, {
        where: { id: tracked.filter(send => send.threadId === threadId && !send.initialScanAt).map(send => send.id) },
      });
    }
    // The cursor comes from the start of the run, so mail that arrived during it is seen next time.
    const [saved] = await model.familyEmailMailbox.update({
      historyId: profile.historyId, lastSuccessAt: new Date(), syncError: null,
    }, owner);
    return Boolean(saved) || Boolean(await model.familyEmailMailbox.count(owner));
  } finally {
    await model.familyEmailMailbox.update({ lease: null, leaseUntil: null }, owner);
  }
}

function syncErrorMessage(error) {
  const status = Number(error.response?.status || error.code);
  const reason = String(error.response?.data?.error || error.message || "");
  if (error.code === "ENOENT") return "The lab's Google account is not connected. Connect it in Settings";
  if (reason.includes("invalid_grant") || status === 401) {
    return "Gmail access was revoked or expired. Reconnect the lab's Google account in Settings";
  }
  if (status === 403) return "The lab's Google authorization cannot read mail. Reconnect it in Settings";
  return "Gmail reply sync failed";
}

async function recordSyncError(labId, error) {
  const syncError = syncErrorMessage(error);
  // Failure before identifying the account must not mark historical accounts broken.
  const latest = await model.familyEmailMailbox.findOne({ where: { labId }, order: [["updatedAt", "DESC"]] });
  if (latest) return latest.update({ syncError });
  const [placeholder] = await model.familyEmailMailbox.findOrCreate({ where: { labId, account: "" } });
  await placeholder.update({ syncError });
}

// Page refreshes and the scheduler share the same mailbox scan. The database
// lease in syncLab still protects against workers in other processes.
const activeChecks = new Map();
async function checkReplies(labId) {
  const id = Number(labId);
  if (!(await enabled(id))) return false;
  if (!activeChecks.has(id)) {
    const check = syncLab(id).catch(async error => {
      try {
        await recordSyncError(id, error);
      } catch (recordError) {
        console.warn("Could not record the reply sync error for lab", id, recordError.name);
      }
      console.warn("Family email reply sync failed for lab", id, error.code || error.name);
      return false;
    }).finally(() => activeChecks.delete(id));
    activeChecks.set(id, check);
  }
  return activeChecks.get(id);
}

async function syncEnabledLabs() {
  for (const labId of await enabledLabs()) await checkReplies(labId);
}

module.exports = {
  gmailFor, mailboxAddress, accept, enabled, prepareSend, storedMessageId, findInSent, checkReplies, syncEnabledLabs, syncLab, classify, matchSend,
  recordReply, resolveUncertainSend, syncErrorMessage, uncertainSince, RESCAN_DAYS,
};
