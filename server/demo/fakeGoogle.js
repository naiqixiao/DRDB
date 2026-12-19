// In-memory stand-in for the Google APIs DRDB uses (Gmail, Calendar, Forms),
// for the local demo only. Nothing here talks to Google. State is saved to
// demo/runtime/state.json so it survives restarts and can be inspected.
//
// Every OAuth2 client in the demo process routes its requests through
// handle(); see install.js. The lab is identified by the fake token's
// demo_account field, which is the lab's mailbox address.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const RUNTIME = path.join(__dirname, "runtime");
const STATE_FILE = path.join(RUNTIME, "state.json");
const CHOICE_TITLE = "Which time works for your family?";
const PREFERRED_TITLE = "Anything else we should know?";
const NONE_LABEL = "None of these times work";

let state = load();

function empty() {
  return {
    seq: 1000, historyId: 5000,
    messages: [],      // Gmail messages across all demo mailboxes
    labels: {},        // account -> [{ id, name }]
    forms: {},         // formId -> form
    events: [],        // calendar events created by DRDB
    blocks: [],        // busy blocks added in the panel (non-DRDB calendar entries)
    calendars: [],     // secondary calendars created through calendars.insert
    faults: { nextGmailSend: null },
    log: [],
  };
}

function load() {
  try {
    return { ...empty(), ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) };
  } catch {
    return empty();
  }
}

function save() {
  fs.mkdirSync(RUNTIME, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
}

function reset() {
  state = empty();
  save();
}

const nextId = (prefix = "") => `${prefix}${(++state.seq).toString(16)}${crypto.randomBytes(3).toString("hex")}`;

function note(account, text) {
  state.log.unshift({ at: new Date().toISOString(), account, text });
  state.log = state.log.slice(0, 200);
}

function httpError(status, message) {
  const error = new Error(message);
  error.code = status;
  error.response = { status, data: { error: { code: status, message } } };
  return error;
}

// ─── MIME helpers ────────────────────────────────────────────────────

function decodeWords(value) {
  return String(value || "").replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, b64) => Buffer.from(b64, "base64").toString("utf8"))
    .replace(/\?=\s+=\?/g, "");
}

function parseRaw(raw) {
  const text = Buffer.from(String(raw).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  const split = text.indexOf("\r\n\r\n");
  const headerText = split >= 0 ? text.slice(0, split) : text;
  const headers = [];
  for (const line of headerText.split(/\r\n(?![ \t])/)) {
    const at = line.indexOf(":");
    if (at > 0) headers.push({ name: line.slice(0, at).trim(), value: decodeWords(line.slice(at + 1).trim()) });
  }
  let html = "";
  const htmlPart = text.match(/Content-Type: text\/html;[^\r\n]*\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/);
  if (htmlPart) html = Buffer.from(htmlPart[1].replace(/\s+/g, ""), "base64").toString("utf8");
  return { headers, html };
}

const header = (message, name) => message.headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
const addressOf = (value) => (String(value || "").match(/<([^<>]+)>\s*$/)?.[1] || value || "").trim().toLowerCase();

function metadata(message, wanted) {
  const names = wanted && [].concat(wanted).map((n) => n.toLowerCase());
  return {
    id: message.id, threadId: message.threadId, labelIds: message.labelIds,
    historyId: String(message.historyId), internalDate: String(message.internalDate),
    snippet: (message.html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140),
    payload: { headers: names ? message.headers.filter((h) => names.includes(h.name.toLowerCase())) : message.headers },
  };
}

function addMessage({ account, labelIds, headers, html, internalDate, threadId }) {
  if (!headers.some((h) => h.name.toLowerCase() === "message-id")) {
    headers.push({ name: "Message-ID", value: `<${nextId("demo")}@mail.example.org>` });
  }
  if (!threadId) {
    const refs = `${headers.find((h) => /^in-reply-to$/i.test(h.name))?.value || ""} ${headers.find((h) => /^references$/i.test(h.name))?.value || ""}`;
    const parent = state.messages.find((m) => m.account === account && refs.includes(header(m, "Message-ID")));
    threadId = parent?.threadId;
  }
  const id = nextId();
  const message = {
    id, threadId: threadId || id, account, labelIds, headers, html,
    internalDate: internalDate ?? Date.now(), historyId: ++state.historyId,
  };
  state.messages.push(message);
  return message;
}

// ─── Gmail ───────────────────────────────────────────────────────────

function gmail(account, method, route, params, data) {
  const mine = () => state.messages.filter((m) => m.account === account);
  let m;
  if (route === "profile") {
    return { emailAddress: account, historyId: String(state.historyId), messagesTotal: mine().length };
  }
  if (route === "labels" && method === "GET") return { labels: state.labels[account] || [] };
  if (route === "labels" && method === "POST") {
    const label = { id: `Label_${++state.seq}`, name: data?.name || "Label" };
    (state.labels[account] ||= []).push(label);
    return label;
  }
  if (route === "messages/send") {
    const fault = state.faults.nextGmailSend;
    if (fault) {
      state.faults.nextGmailSend = null;
      note(account, `Simulated Gmail send failure (${fault})`);
      throw httpError(fault === "timeout" ? 503 : 400, fault === "timeout" ? "Backend Error (simulated)" : "Invalid To header (simulated)");
    }
    const { headers, html } = parseRaw(data.raw);
    const message = addMessage({ account, labelIds: ["SENT"], headers, html, threadId: data.threadId });
    note(account, `Sent "${header(message, "Subject")}" to ${header(message, "To")}`);
    return { id: message.id, threadId: message.threadId, labelIds: message.labelIds };
  }
  if ((m = route.match(/^messages\/([^/]+)\/modify$/))) {
    const message = mine().find((x) => x.id === m[1]);
    if (!message) throw httpError(404, "Requested entity was not found.");
    message.labelIds = [...new Set([...message.labelIds, ...(data?.addLabelIds || [])])]
      .filter((l) => !(data?.removeLabelIds || []).includes(l));
    return metadata(message);
  }
  if (route === "messages" && method === "GET") {
    let list = mine();
    const q = String(params?.q || "");
    if (/in:sent/.test(q)) list = list.filter((x) => x.labelIds.includes("SENT"));
    const msgid = q.match(/rfc822msgid:(\S+)/)?.[1];
    if (msgid) list = list.filter((x) => header(x, "Message-ID") === `<${msgid}>`);
    const after = q.match(/after:(\d+)/)?.[1];
    const before = q.match(/before:(\d+)/)?.[1];
    if (after) list = list.filter((x) => x.internalDate >= Number(after) * 1000);
    if (before) list = list.filter((x) => x.internalDate < Number(before) * 1000);
    // Family email history: {from:a to:a cc:a} OR ... matches any address in those headers.
    const people = [...q.matchAll(/\b(?:from|to|cc):([^\s{}]+@[^\s{}]+)/g)].map((match) => match[1].toLowerCase());
    if (people.length) {
      list = list.filter((x) => ["From", "To", "Cc"].some((name) =>
        people.some((person) => String(header(x, name) || "").toLowerCase().includes(person))));
    }
    list = list.sort((a, b) => b.internalDate - a.internalDate).slice(0, Number(params?.maxResults) || 100);
    return { messages: list.map((x) => ({ id: x.id, threadId: x.threadId })), resultSizeEstimate: list.length };
  }
  if ((m = route.match(/^messages\/([^/]+)$/))) {
    const message = mine().find((x) => x.id === m[1]);
    if (!message) throw httpError(404, "Requested entity was not found.");
    const result = metadata(message, params?.metadataHeaders);
    if (params?.format === "full") {
      result.payload.mimeType = "text/html";
      result.payload.body = { data: Buffer.from(message.html || "").toString("base64url") };
    }
    return result;
  }
  if ((m = route.match(/^threads\/([^/]+)$/))) {
    const messages = mine().filter((x) => x.threadId === m[1]).sort((a, b) => a.internalDate - b.internalDate);
    if (!messages.length) throw httpError(404, "Requested entity was not found.");
    return { id: m[1], historyId: String(state.historyId), messages: messages.map((x) => metadata(x, params?.metadataHeaders)) };
  }
  if (route === "history") {
    const start = Number(params?.startHistoryId);
    if (!Number.isFinite(start)) throw httpError(400, "Invalid startHistoryId");
    const added = mine().filter((x) => x.historyId > start);
    return {
      historyId: String(state.historyId),
      history: added.map((x) => ({ id: String(x.historyId), messagesAdded: [{ message: { id: x.id, threadId: x.threadId, labelIds: x.labelIds } }] })),
    };
  }
  if (route.startsWith("settings/sendAs")) {
    return { sendAs: [{ sendAsEmail: account, isDefault: true, isPrimary: true, displayName: "" }] };
  }
  if (route === "drafts" || route.startsWith("drafts")) return { drafts: [] };
  return null;
}

// ─── Calendar ────────────────────────────────────────────────────────

const toMs = (v) => (v?.dateTime ? Date.parse(v.dateTime) : v?.date ? Date.parse(v.date) : Date.parse(v));

function calendar(account, method, route, params, data, tz) {
  let m;
  if (route === "freeBusy") {
    const from = Date.parse(data.timeMin);
    const to = Date.parse(data.timeMax);
    const calendars = {};
    for (const { id } of data.items || []) {
      const busy = [
        ...state.blocks.filter((b) => b.calendarId === id),
        ...state.events.filter((e) => e.calendarId === id && e.status !== "cancelled" && e.transparency !== "transparent"),
      ].map((e) => ({ start: e.startMs, end: e.endMs }))
        .filter((e) => e.end > from && e.start < to)
        .sort((a, b) => a.start - b.start)
        .map((e) => ({ start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString() }));
      calendars[id] = { busy };
    }
    return { kind: "calendar#freeBusy", timeMin: data.timeMin, timeMax: data.timeMax, calendars };
  }
  if ((m = route.match(/^calendars\/([^/]+)\/events(?:\/([^/]+))?$/))) {
    const calendarId = decodeURIComponent(m[1]);
    const eventId = m[2] && decodeURIComponent(m[2]);
    const withTimes = (event, body) => {
      if (body?.start) { event.start = body.start; event.startMs = toMs(withZone(body.start, tz)); }
      if (body?.end) { event.end = body.end; event.endMs = toMs(withZone(body.end, tz)); }
    };
    if (!eventId && method === "POST") {
      const id = data?.id || nextId("evt");
      if (state.events.some(e => e.id === id && e.calendarId === calendarId)) throw httpError(409, "Duplicate event");
      const event = {
        id, calendarId, status: data?.status || "confirmed", summary: data?.summary, description: data?.description,
        attendees: data?.attendees, colorId: data?.colorId, transparency: data?.transparency,
        htmlLink: `http://localhost:3000/demo/#calendar-${id}`,
      };
      withTimes(event, data);
      state.events.push(event);
      note(account, `Calendar: created ${event.status === "tentative" ? "tentative " : ""}"${event.summary || "event"}" on ${calendarId}${event.colorId ? ` (color ${event.colorId})` : ""}`);
      return event;
    }
    if (!eventId) {
      return { items: state.events.filter((e) => e.calendarId === calendarId && e.status !== "cancelled") };
    }
    const event = state.events.find((e) => e.id === eventId && e.calendarId === calendarId);
    if (!event) throw httpError(404, "Not Found");
    if (method === "DELETE") {
      event.status = "cancelled";
      note(account, `Calendar: deleted "${event.summary || "event"}"`);
      return "";
    }
    if (method === "PATCH" || method === "PUT") {
      Object.assign(event, { summary: data?.summary ?? event.summary, description: data?.description ?? event.description });
      if (data?.attendees) event.attendees = data.attendees;
      withTimes(event, data);
      note(account, `Calendar: updated "${event.summary || "event"}"`);
    }
    return event;
  }
  if ((m = route.match(/^users\/me\/calendarList\/([^/]+)$/))) {
    return { id: decodeURIComponent(m[1]), backgroundColor: "#9fe1e7", foregroundColor: "#000000" };
  }
  if (route.startsWith("users/me/calendarList")) {
    return { items: [
      { id: account, summary: account, accessRole: "owner", primary: true },
      ...state.calendars.filter((c) => c.account === account).map(({ id, summary }) => ({ id, summary, accessRole: "owner" })),
    ] };
  }
  if (route === "calendars" && method === "POST") {
    const created = { id: `${nextId("cal")}@group.calendar.google.com`, summary: data?.summary, timeZone: data?.timeZone, account };
    state.calendars.push(created);
    note(account, `Calendar: created calendar "${created.summary}"`);
    return { id: created.id, summary: created.summary, timeZone: created.timeZone };
  }
  if (route === "calendars") return { items: [] };
  if (route.startsWith("calendars/")) return { id: route.split("/")[1], summary: "Demo calendar" };
  return null;
}

// "2026-12-21T10:00:00" + timeZone -> an absolute instant.
function withZone(value, fallbackZone) {
  if (!value?.dateTime || /Z|[+-]\d\d:\d\d$/.test(value.dateTime)) return value;
  const moment = require("moment-timezone");
  return { dateTime: moment.tz(value.dateTime, value.timeZone || fallbackZone || "America/Toronto").toISOString() };
}

// ─── Forms ───────────────────────────────────────────────────────────

const responderUrl = (formId) => `https://docs.google.com/forms/d/e/${formId}/viewform`;

function forms(account, method, route, params, data) {
  let m;
  if (route === "forms" && method === "POST") {
    const formId = nextId("form");
    state.forms[formId] = {
      formId, account, title: data?.info?.title || "Untitled form", documentTitle: data?.info?.documentTitle,
      description: "", published: false, accepting: false, pageBreaks: 0, items: [],
      labels: [], choiceQuestionId: null, preferredQuestionId: null, entryId: 100000 + state.seq,
      responses: [], createdAt: new Date().toISOString(),
    };
    note(account, `Forms: created form ${formId}`);
    return { formId, info: data?.info };
  }
  if (!(m = route.match(/^forms\/([^/:]+)(?::(\w+)|\/(responses))?$/))) return null;
  const form = state.forms[decodeURIComponent(m[1])];
  if (!form) throw httpError(404, "Requested entity was not found.");
  const action = m[2] || m[3];
  if (action === "batchUpdate") {
    const replies = (data?.requests || []).map((request) => {
      if (request.updateFormInfo) {
        const { info = {}, updateMask = "" } = request.updateFormInfo;
        if (updateMask.includes("title")) form.title = info.title;
        if (updateMask.includes("description")) form.description = info.description;
      }
      if (!request.createItem) return {};
      const item = request.createItem.item;
      const itemId = nextId("item");
      const question = item.questionItem?.question;
      if (item.pageBreakItem) form.pageBreaks++;
      if (!question) {
        form.items.push({ kind: item.pageBreakItem ? "page" : "text", title: item.title, description: item.description });
        return { createItem: { itemId } };
      }
      const questionId = nextId("q");
      const kind = question.choiceQuestion ? "choice" : question.dateQuestion ? "date" : question.timeQuestion ? "time" : "paragraph";
      form.items.push({ kind, title: item.title, questionId, required: Boolean(question.required) });
      if (kind === "choice") {
        form.labels = question.choiceQuestion.options.map((o) => o.value).filter((v) => v !== NONE_LABEL);
        form.choiceQuestionId = questionId;
      }
      if (kind === "paragraph") form.preferredQuestionId = questionId;
      return { createItem: { itemId, questionId: [questionId] } };
    });
    return { replies, form: { formId: form.formId } };
  }
  if (action === "setPublishSettings") {
    const s = data?.publishSettings?.publishState || {};
    const wasAccepting = form.accepting;
    form.published = Boolean(s.isPublished);
    form.accepting = Boolean(s.isAcceptingResponses);
    if (wasAccepting && !form.accepting) note(account, `Forms: closed form ${form.formId}`);
    return { publishSettings: data?.publishSettings };
  }
  if (action === "responses") return { responses: form.responses };
  return { formId: form.formId, info: { title: form.title }, responderUri: responderUrl(form.formId) };
}

// The signed-out responder page that googleFormsOffer.js fetches to verify the
// form is public and read the prefill entry ID.
function responderHtml(url) {
  const formId = String(url).match(/^https:\/\/docs\.google\.com\/forms\/d\/e\/([^/?#]+)\/viewform/)?.[1];
  if (!formId) return undefined;
  const form = state.forms[formId];
  if (!form?.published) return null;
  const load = [null, [null, [[1, CHOICE_TITLE, null, 2, [[form.entryId, [...form.labels, NONE_LABEL].map((v) => [v])]]]]]];
  return `<html><body><h1>${form.title}</h1><p>${CHOICE_TITLE}</p>${[...form.labels, NONE_LABEL].map((l) => `<label>${l}</label>`).join("")}` +
    `<script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(load)};</script></body></html>`;
}

// ─── Entry point ─────────────────────────────────────────────────────

function handle(credentials, opts) {
  const account = credentials?.demo_account;
  if (!account) throw httpError(401, "Demo token without demo_account; refusing the request.");
  const url = new URL(opts.url);
  const params = { ...Object.fromEntries(url.searchParams), ...(opts.params || {}) };
  const method = String(opts.method || "GET").toUpperCase();
  let data = opts.data ?? opts.body;
  if (typeof data === "string") { try { data = JSON.parse(data); } catch { /* keep string */ } }
  const p = url.pathname;
  let result = null;
  let m;
  if ((m = p.match(/^\/gmail\/v1\/users\/[^/]+\/(.+)$/))) result = gmail(account, method, m[1], params, data);
  else if ((m = p.match(/^\/calendar\/v3\/(.+)$/))) result = calendar(account, method, m[1], params, data, data?.timeZone);
  else if ((m = p.match(/^\/v1\/(forms.*)$/))) result = forms(account, method, m[1], params, data);
  else if ((m = p.match(/^\/drive\/v3\/files\/([^/]+)$/))) {
    const form = state.forms[m[1]];
    if (!form || form.account !== account) throw httpError(404, "Form not found.");
    if (method === "PATCH" && data?.trashed === true) {
      Object.assign(form, { trashed: true, published: false, accepting: false });
    }
    result = { id: form.formId, mimeType: "application/vnd.google-apps.form", trashed: Boolean(form.trashed) };
  }
  else if (/oauth2|tokeninfo|userinfo/.test(p)) result = { email: account, scope: credentials.scope, expires_in: 3600 };
  if (result === null) {
    console.warn(`[demo-google] Unhandled ${method} ${url.host}${p}; returning an empty result.`);
    result = {};
  }
  save();
  return { data: result, status: 200, statusText: "OK", headers: {}, config: opts };
}

// ─── Panel helpers (the family's side of the conversation) ───────────

// values: { [questionId]: text }, as Google returns them (date YYYY-MM-DD, time HH:MM).
function submitResponse(formId, { label, values = {} }) {
  const form = state.forms[formId];
  if (!form) throw new Error("Unknown form.");
  if (!form.accepting) throw new Error("This form is no longer accepting responses.");
  const now = new Date().toISOString();
  const answers = { [form.choiceQuestionId]: { questionId: form.choiceQuestionId, textAnswers: { answers: [{ value: label }] } } };
  for (const [questionId, value] of Object.entries(values)) {
    if (value) answers[questionId] = { questionId, textAnswers: { answers: [{ value: String(value) }] } };
  }
  form.responses.push({ responseId: nextId("resp"), createTime: now, lastSubmittedTime: now, answers });
  const extra = Object.values(values).filter(Boolean).join(" · ");
  note(form.account, `Forms: family answered ${formId}: ${label}${extra ? ` (${extra})` : ""}`);
  save();
}

// Question IDs by kind, in form order: { date, from, to, notes }.
function questionIds(form) {
  const times = form.items.filter((i) => i.kind === "time");
  return {
    date: form.items.find((i) => i.kind === "date")?.questionId,
    from: times[0]?.questionId, to: times[1]?.questionId,
    notes: form.preferredQuestionId,
  };
}

// kind: parent | other-address | auto | bounce
function familyReply(messageId, kind, body, minutesAgo = 0) {
  const original = state.messages.find((m) => m.id === messageId);
  if (!original) throw new Error("Unknown message.");
  const to = header(original, "To");
  const family = addressOf(to);
  const subject = header(original, "Subject") || "";
  const ref = header(original, "Message-ID");
  const base = [
    { name: "To", value: header(original, "From") },
    { name: "In-Reply-To", value: ref },
    { name: "References", value: ref },
  ];
  let headers;
  let html;
  if (kind === "bounce") {
    headers = [...base, { name: "From", value: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>" },
      { name: "Subject", value: "Delivery Status Notification (Failure)" },
      { name: "Content-Type", value: 'multipart/report; report-type=delivery-status; boundary="demo"' }];
    html = `<p>Address not found. Your message wasn't delivered to <b>${family}</b> because the address couldn't be found.</p>`;
  } else if (kind === "auto") {
    headers = [...base, { name: "From", value: to }, { name: "Subject", value: `Automatic reply: ${subject}` },
      { name: "Auto-Submitted", value: "auto-replied" }];
    html = `<p>${body || "I am away until next Monday with limited access to email."}</p>`;
  } else {
    const from = kind === "other-address" ? `Other Parent <other.parent.${state.seq}@example.org>` : to;
    headers = [...base, { name: "From", value: from }, { name: "Subject", value: `Re: ${subject}` }];
    html = `<p>${body || "Thanks! Could we move this to a bit later in the day?"}</p>`;
  }
  const message = addMessage({
    account: original.account, labelIds: ["INBOX", "UNREAD"], headers, html,
    threadId: original.threadId, internalDate: Date.now() - minutesAgo * 60000,
  });
  note(original.account, `Inbox: ${kind} message from ${header(message, "From")}`);
  save();
  return message;
}

function addBlock({ calendarId, start, end, summary }) {
  state.blocks.push({ id: nextId("blk"), calendarId, startMs: Date.parse(start), endMs: Date.parse(end), summary: summary || "Busy (demo)" });
  save();
}

function removeBlock(id) {
  state.blocks = state.blocks.filter((b) => b.id !== id);
  save();
}

function setFault(value) {
  state.faults.nextGmailSend = value || null;
  save();
}

// Shift a message's timestamp (seeding uses this to build history).
function backdate(messageId, internalDate) {
  const message = state.messages.find((m) => m.id === messageId);
  if (message) message.internalDate = internalDate;
  save();
}

module.exports = {
  CHOICE_TITLE, PREFERRED_TITLE, NONE_LABEL,
  get state() { return state; },
  handle, responderHtml, reset, submitResponse, questionIds, familyReply, addBlock, removeBlock, setFault, backdate,
  header, addressOf,
};
