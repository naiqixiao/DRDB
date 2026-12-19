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

// Fetch only the recorded inbound message, never a caller-supplied Gmail ID.
async function previewReply(labId, reply) {
  const gmail = google.gmail({ version: "v1", auth: getLabOAuth2Client(labId) });
  const { data: profile } = await gmail.users.getProfile({ userId: "me" });
  if (profile.emailAddress?.toLowerCase() !== reply.account) return null;
  const { data } = await gmail.users.messages.get({ userId: "me", id: reply.messageId, format: "full" });
  if (data.id !== reply.messageId || data.threadId !== reply.threadId ||
      data.labelIds?.some(label => label === "SENT" || label === "DRAFT")) return null;
  const headers = Object.fromEntries((data.payload?.headers || []).map(h => [h.name.toLowerCase(), h.value]));
  const body = messageText(data.payload);
  return {
    subject: headers.subject || "(No subject)", from: headers.from || "", receivedAt: reply.receivedAt,
    text: body || data.snippet || "", snippetOnly: !body && Boolean(data.snippet),
  };
}

module.exports = { previewReply };
