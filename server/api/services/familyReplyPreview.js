const { convert } = require("html-to-text");
const { google } = require("googleapis");
const { getLabOAuth2Client } = require("../utils/emailUtil");

function messageText(part) {
  if (!part || part.filename || part.mimeType === "message/rfc822") return "";
  const header = name => part.headers?.find(h => h.name.toLowerCase() === name)?.value || "";
  if (/^attachment/i.test(header("content-disposition"))) return "";
  const type = part.mimeType?.toLowerCase();
  if (type?.startsWith("multipart/")) {
    const parts = part.parts || [];
    if (type === "multipart/alternative") {
      for (const child of [...parts].sort((a, b) =>
        Number(b.mimeType === "text/plain") - Number(a.mimeType === "text/plain"))) {
        const text = messageText(child);
        if (text) return text;
      }
      return "";
    }
    return parts.map(messageText).filter(Boolean).join("\n\n");
  }
  if (!part.body?.data || !["text/plain", "text/html"].includes(type)) return "";
  const bytes = Buffer.from(part.body.data, "base64url");
  const charset = header("content-type").match(/charset\s*=\s*["']?([^;"'\s]+)/i)?.[1];
  let text;
  try {
    text = new TextDecoder(charset).decode(bytes);
  } catch {
    text = bytes.toString("utf8");
  }
  if (type === "text/plain") return text.trim();
  return convert(text, {
    wordwrap: false,
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "a", options: { ignoreHref: true } },
    ],
  }).trim();
}

const mailbox = value => value?.trim().toLowerCase();
const incoming = (data, reply) => data.id === reply.messageId && data.threadId === reply.threadId &&
  !data.labelIds?.some(label => label === "SENT" || label === "DRAFT");

function fromAddress(message) {
  return senderAddress(message.payload?.headers?.find(h => h.name.toLowerCase() === "from")?.value || "");
}

function senderAddress(from) {
  const value = (from.match(/<([^<>]+)>/)?.[1] || from).trim();
  return /^[^\s<>@,]+@[^\s<>@,]+$/.test(value) ? value : null;
}

// Gmail message IDs are immutable within an account. Keep only a bounded
// in-memory cache of From headers, never message bodies or failed lookups.
const senders = new Map();
async function replySenders(labId, replies, { refresh = false } = {}) {
  const result = new Map();
  const pending = [];
  for (const reply of replies) {
    if (!reply?.messageId || !reply.account) continue;
    const key = JSON.stringify([labId, reply.account, reply.threadId, reply.messageId]);
    if (!refresh && senders.has(key)) result.set(reply.id, senders.get(key));
    else pending.push({ reply, key });
  }
  if (!pending.length) return result;
  try {
    const gmail = google.gmail({ version: "v1", auth: getLabOAuth2Client(labId) });
    const { data: profile } = await gmail.users.getProfile({ userId: "me" }, { timeout: 3000 });
    async function worker() {
      while (pending.length) {
        const { reply, key } = pending.shift();
        if (mailbox(profile.emailAddress) !== mailbox(reply.account)) continue;
        try {
          const { data } = await gmail.users.messages.get({
            userId: "me", id: reply.messageId, format: "metadata", metadataHeaders: ["From"],
          }, { timeout: 3000 });
          const address = incoming(data, reply) && fromAddress(data);
          if (!address) continue;
          result.set(reply.id, address);
          senders.set(key, address);
          if (senders.size > 500) senders.delete(senders.keys().next().value);
        } catch {
          // Missing messages should not hide the rest of the queue.
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
  } catch {
    // Keep the saved queue available while Gmail is offline.
  }
  return result;
}

// Only a single, unambiguous mailbox can be used for a reply. Never pass
// the raw incoming address list or arbitrary header text to the MIME encoder.
function replyEnvelope(headers, reply) {
  const raw = (headers["reply-to"] || headers.from || "").trim();
  const to = raw.match(/^(?:(?:"[^"\r\n]*"[ \t]*|[^<>,;\r\n]*)<([^<>]+)>|([^<>]+))$/);
  const recipient = (to?.[1] || to?.[2] || "").trim();
  const messageId = (headers["message-id"] || "").trim();
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/i.test(recipient) ||
      recipient.length > 254 || mailbox(recipient) === mailbox(reply.account) ||
      !/^<[^<>\s\x00-\x1f]+>$/.test(messageId) || messageId.length > 500 || !reply.threadId) return null;
  const ids = (headers.references || "").match(/<[^<>\s\x00-\x1f]+>/g) || [];
  const subject = (headers.subject || "").replace(/[\r\n]+/g, " ");
  const sender = senderAddress(headers.from || "");
  return { recipient, differentRecipient: mailbox(sender) !== mailbox(recipient), messageId, threadId: reply.threadId,
    references: [...ids.filter(id => id.length <= 500).slice(-15), messageId],
    subject: !subject || /^re:/i.test(subject) ? subject : `Re: ${subject}` };
}

// Fetch only the recorded inbound message, never a caller-supplied Gmail ID.
async function previewReply(labId, reply, context = {}) {
  const auth = getLabOAuth2Client(labId);
  const gmail = google.gmail({ version: "v1", auth });
  const { data: profile } = await gmail.users.getProfile({ userId: "me" });
  if (!mailbox(reply.account) || mailbox(profile.emailAddress) !== mailbox(reply.account)) {
    throw Object.assign(new Error("Mailbox mismatch"), { code: "REPLY_MAILBOX_MISMATCH" });
  }
  const { data } = await gmail.users.messages.get({ userId: "me", id: reply.messageId, format: "full" });
  if (!incoming(data, reply)) return null;
  const headers = Object.fromEntries((data.payload?.headers || []).map(h => [h.name.toLowerCase(), h.value]));
  context.auth = auth;
  context.envelope = replyEnvelope(headers, reply);
  const body = messageText(data.payload);
  return {
    subject: headers.subject || "(No subject)", from: headers.from || "", receivedAt: reply.receivedAt,
    text: body || data.snippet || "", snippetOnly: !body && Boolean(data.snippet),
  };
}

module.exports = { previewReply, replySenders };
