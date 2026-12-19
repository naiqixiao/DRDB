const { google } = require("googleapis");
const model = require("../models/DRDB");
const { getLabOAuth2Client } = require("../utils/emailUtil");

const PAGE_SIZE = 20;
const HEADERS = ["From", "To", "Cc", "Subject", "Date"];

// Family.Email is free text; keep only plain addresses so the Gmail query stays well-formed.
function familyAddresses(value) {
  return [...new Set(String(value || "")
    .split(/[\s,;]+/)
    .map(part => part.trim().toLowerCase())
    .filter(part => /^[^\s@{}()"<>]+@[^\s@{}()"<>]+\.[^\s@{}()"<>]+$/.test(part)))];
}

const addressOf = value => (value?.match(/<([^<>]+)>\s*$/)?.[1] || value || "").trim().toLowerCase();
const nameOf = value => (value?.match(/^\s*"?([^"<]*?)"?\s*</)?.[1] || "").trim() || addressOf(value);

function summarize(message, account) {
  const headers = Object.fromEntries(
    (message.payload?.headers || []).map(({ name, value }) => [name.toLowerCase(), value])
  );
  const labels = message.labelIds || [];
  const sent = labels.includes("SENT") || addressOf(headers.from) === account;
  return {
    id: message.id,
    threadId: message.threadId,
    date: new Date(Number(message.internalDate)).toISOString(),
    direction: sent ? "sent" : "received",
    from: nameOf(headers.from),
    to: headers.to || "",
    subject: headers.subject || "(no subject)",
    snippet: message.snippet || "",
    unread: labels.includes("UNREAD"),
  };
}

class HistoryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function listFamilyEmails({ labId, familyId, pageToken }) {
  const family = await model.family.findByPk(familyId, { attributes: ["id", "Email"] });
  if (!family) throw new HistoryError(404, "Family not found.");
  const addresses = familyAddresses(family.Email);
  if (!addresses.length) return { addresses, messages: [], nextPageToken: null };

  let auth;
  try {
    auth = getLabOAuth2Client(labId);
  } catch {
    throw new HistoryError(409, "This lab's Gmail account isn't connected.");
  }
  const gmail = google.gmail({ version: "v1", auth });
  const matches = addresses.map(a => `from:${a} to:${a} cc:${a}`).join(" ");
  const q = `-in:drafts {${matches}}`;

  const [{ data: profile }, { data: list }] = await Promise.all([
    gmail.users.getProfile({ userId: "me" }),
    gmail.users.messages.list({ userId: "me", q, maxResults: PAGE_SIZE, pageToken: pageToken || undefined }),
  ]);
  const account = profile.emailAddress.toLowerCase();
  const results = await Promise.all((list.messages || []).map(async ({ id }) => {
    const { data } = await gmail.users.messages.get({
      userId: "me", id, format: "metadata", metadataHeaders: HEADERS,
    });
    if (data.labelIds?.includes("DRAFT")) return null;
    return summarize(data, account);
  }));
  const messages = results.filter(Boolean);
  messages.sort((a, b) => b.date.localeCompare(a.date));
  return { account, addresses, messages, nextPageToken: list.nextPageToken || null };
}

module.exports = { listFamilyEmails, familyAddresses, summarize, HistoryError, PAGE_SIZE };
