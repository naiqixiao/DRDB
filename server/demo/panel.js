// The demo control panel at http://localhost:3000/demo/: plays the family's
// side (answer offer forms, reply to or bounce emails), runs the pollers on
// demand, and shows everything the fake Google received. Local requests only.
const express = require("express");
const fake = require("./fakeGoogle");

const router = express.Router();
router.use((req, res, next) => {
  const ip = req.socket.remoteAddress || "";
  if (!/^(::1|127\.|::ffff:127\.)/.test(ip)) return res.status(403).send("The demo panel only answers local requests.");
  res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  next();
});
router.use(express.urlencoded({ extended: false }));

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const when = (ms) => new Date(ms).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" });
const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

// Families' form links point at docs.google.com; send them to the local form page.
const localLinks = (html) => String(html || "").replace(
  /https:\/\/docs\.google\.com\/forms\/d\/e\/([^/"?]+)\/viewform(\?[^"]*)?/g,
  (_, id, query) => `/demo/forms/${id}${(query || "").replace(/&amp;/g, "&")}`
);

const CSS = `
:root{--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--bg:#f8fafc;--blue:#1e40af;--soft:#eff6ff;--green:#15803d;--red:#b91c1c;--amber:#b45309}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
header{background:var(--blue);color:#fff;padding:18px 28px}header h1{margin:0;font-size:20px}header p{margin:4px 0 0;opacity:.85}
main{max-width:1180px;margin:0 auto;padding:20px 28px 60px}section{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px 20px;margin:0 0 18px}
h2{font-size:16px;margin:0 0 10px}h3{font-size:14px;margin:14px 0 6px}table{width:100%;border-collapse:collapse}td,th{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.03em}.muted{color:var(--muted)}.tag{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;background:var(--soft);color:var(--blue)}
.tag.green{background:#dcfce7;color:var(--green)}.tag.red{background:#fee2e2;color:var(--red)}.tag.amber{background:#fef3c7;color:var(--amber)}
button,.btn{font:inherit;border:1px solid var(--blue);background:var(--blue);color:#fff;border-radius:6px;padding:5px 12px;cursor:pointer;text-decoration:none;display:inline-block}
button.ghost,.btn.ghost{background:#fff;color:var(--blue)}form.inline{display:inline}input[type=text],textarea,select{font:inherit;padding:5px 8px;border:1px solid var(--line);border-radius:6px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.thread{border:1px solid var(--line);border-radius:8px;margin:10px 0;overflow:hidden}
.msg{padding:10px 14px;border-top:1px solid var(--line)}.msg:first-child{border-top:0}.msg.in{background:#fffbeb}.msg .body{margin-top:6px;padding:8px 12px;background:#fff;border-left:3px solid var(--line)}
.msg.in .body{border-left-color:#f59e0b}details summary{cursor:pointer;color:var(--blue)}.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.flash{background:#dcfce7;border:1px solid #86efac;padding:8px 14px;border-radius:8px;margin-bottom:16px}.flash.err{background:#fee2e2;border-color:#fca5a5}
code{background:#f1f5f9;padding:1px 5px;border-radius:4px}`;

function page(title, body, flash) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head><body>${body.replace("<!--flash-->",
    flash ? `<div class="flash${String(flash).startsWith("Error") ? " err" : ""}">${esc(flash)}</div>` : "")}</body></html>`;
}

function threads(account) {
  const byThread = new Map();
  for (const m of fake.state.messages.filter((x) => x.account === account)) {
    if (!byThread.has(m.threadId)) byThread.set(m.threadId, []);
    byThread.get(m.threadId).push(m);
  }
  return [...byThread.values()].map((ms) => ms.sort((a, b) => a.internalDate - b.internalDate))
    .sort((a, b) => b[b.length - 1].internalDate - a[a.length - 1].internalDate);
}

function messageHtml(m) {
  const h = (n) => fake.header(m, n);
  const incoming = !m.labelIds.includes("SENT");
  const kind = /mailer-daemon/i.test(h("From")) ? '<span class="tag red">bounce</span>'
    : h("Auto-Submitted") ? '<span class="tag amber">auto-reply</span>' : incoming ? '<span class="tag">from family</span>' : '<span class="tag green">sent by DRDB</span>';
  const family = !incoming && /@example\.org/.test(h("To")) && !/^(lab-|drdb-)/.test(fake.addressOf(h("To")));
  const actions = !family ? "" : `
    <details><summary>Act as the family</summary>
      <form method="post" action="/demo/mail/${m.id}/reply" class="row" style="margin-top:8px">
        <select name="kind"><option value="parent">Reply from the family</option><option value="other-address">Reply from another address</option>
          <option value="auto">Out-of-office auto-reply</option><option value="bounce">Bounce (address not found)</option></select>
        <input type="text" name="body" size="60" placeholder="Message text (optional)">
        <button>Deliver to lab inbox</button>
      </form></details>`;
  return `<div class="msg${incoming ? " in" : ""}">
    <div class="row">${kind}<strong>${esc(h("Subject"))}</strong><span class="muted">${esc(when(m.internalDate))} · ${esc(ago(m.internalDate))}</span></div>
    <div class="muted">From ${esc(h("From"))} → ${esc(h("To"))}</div>
    <details${incoming ? " open" : ""}><summary>Show message</summary><div class="body">${localLinks(m.html) || "<em>(no body)</em>"}</div></details>
    ${actions}</div>`;
}

router.get("/", async (req, res) => {
  const model = require("../api/models/DRDB");
  const labs = await model.lab.findAll({ attributes: ["id", "LabName", "Email"], order: [["id", "ASC"]] });
  const s = fake.state;
  const forms = Object.values(s.forms).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const offerRows = await model.scheduleTimeOffer.findAll({ attributes: ["id", "formId", "FK_Schedule", "status", "emailState"] });
  const offerByForm = new Map(offerRows.map((o) => [o.formId, o]));
  const rooms = await model.testingRoom.findAll({ attributes: ["name", "calendarId", "FK_Lab"] });
  const lab = Number(req.query.lab) || labs[0]?.id;
  const account = labs.find((l) => l.id === lab)?.Email?.toLowerCase();

  const formRows = forms.map((f) => {
    const o = offerByForm.get(f.formId);
    const status = o ? `<span class="tag${o.status === "responded" ? " green" : ["expired", "withdrawn", "failed"].includes(o.status) ? " red" : ""}">${esc(o.status)}</span>` : "";
    const responses = f.responses.map((r) => {
      const values = Object.values(r.answers).map((a) => a.textAnswers.answers[0].value);
      return `<div>${esc(values.join(" — "))}</div>`;
    }).join("") || '<span class="muted">none yet</span>';
    return `<tr><td>${o ? `#${o.FK_Schedule}` : ""}</td><td>${status}<div class="muted">${f.accepting ? "accepting answers" : "closed"}</div></td>
      <td>${f.labels.map(esc).join("<br>")}</td><td>${responses}</td>
      <td>${f.accepting ? `<a class="btn" href="/demo/forms/${f.formId}" target="_blank">Answer as family</a>` : ""}</td></tr>`;
  }).join("");

  const tabs = labs.map((l) => `<a class="btn${l.id === lab ? "" : " ghost"}" href="/demo/?lab=${l.id}">${esc(l.LabName)}</a>`).join(" ");
  const mail = account ? threads(account).map((t) => `<div class="thread">${t.map(messageHtml).join("")}</div>`).join("") : "";
  const calendarIds = rooms.map((r) => `<option value="${esc(r.calendarId)}">${esc(r.name)} (${esc(r.calendarId)})</option>`).join("");
  const blocks = s.blocks.map((b) => `<tr><td>${esc(b.summary)}</td><td>${esc(b.calendarId)}</td><td>${esc(when(b.startMs))} – ${esc(new Date(b.endMs).toLocaleTimeString("en-CA", { timeStyle: "short" }))}</td>
    <td><form class="inline" method="post" action="/demo/calendar/${b.id}/delete"><button class="ghost">Remove</button></form></td></tr>`).join("");
  const smsFake = require("./fakeTwilio");
  const senders = await model.smsSender.findAll({ attributes: ["id", "labId", "phoneNumber"], order: [["labId", "ASC"]] });
  const labNumberOptions = senders.map((x) => `<option value="${esc(x.phoneNumber)}">${esc(x.phoneNumber)} (lab ${esc(x.labId)})</option>`).join("");
  const byPhone = new Map();
  for (const m of smsFake.messages || []) {
    const phone = m.direction === "inbound" ? m.from : m.to;
    if (!byPhone.has(phone)) byPhone.set(phone, []);
    byPhone.get(phone).push(m);
  }
  const textRows = [...byPhone.entries()].map(([phone, msgs]) => `<tr><td>${esc(phone)}</td><td>${msgs.map((m) =>
    `<div>${m.direction === "inbound" ? "from family" : "from lab"}: ${esc(m.body)} <span class="muted">(${esc(m.status)}${m.errorCode ? " · " + esc(m.errorCode) : ""}, ${esc(when(Date.parse(m.dateCreated)))})</span></div>`).join("")}</td></tr>`).join("");
  const events = s.events.filter((e) => e.status !== "cancelled").slice(-15).reverse().map((e) => `<tr><td>${e.status === "tentative" ? `<span class="tag amber">tentative · color ${esc(e.colorId)}</span> ` : ""}${esc(e.summary)}</td><td>${esc(e.calendarId)}</td><td>${e.startMs ? esc(when(e.startMs)) : ""}</td><td></td></tr>`).join("");
  const waSenders = await model.whatsappSender.findAll({ attributes: ["id", "labId", "phoneNumberId", "phoneNumber"], order: [["labId", "ASC"]] });
  const waNumberOptions = waSenders.map((x) => `<option value="${esc(x.phoneNumberId)}">${esc(x.phoneNumber)} (lab ${esc(x.labId)})</option>`).join("");
  const waByPhone = new Map();
  for (const m of await model.smsMessage.findAll({ where: { channel: "whatsapp" }, order: [["id", "ASC"]], attributes: ["id", "direction", "type", "body", "state", "errorCode", "fromNumber", "toNumber", "whatsappId", "createdAt"] })) {
    const phone = m.direction === "in" ? m.fromNumber : m.toNumber;
    if (!waByPhone.has(phone)) waByPhone.set(phone, []);
    waByPhone.get(phone).push(m);
  }
  const waRows = [...waByPhone.entries()].map(([phone, msgs]) => `<tr><td>${esc(phone)}</td><td>${msgs.map((m) =>
    `<div>${m.direction === "in" ? "from family" : "from lab"}: ${esc(m.body)} <span class="muted">(${esc(m.state)}${m.errorCode ? " · " + esc(m.errorCode) : ""}${m.whatsappId ? " · " + esc(m.whatsappId) : ""}, ${esc(when(+new Date(m.createdAt)))})</span></div>`).join("")}</td></tr>`).join("");

  res.send(page("DRDB demo control panel", `
<header><h1>DRDB demo control panel</h1><p>Plays the family's side and the Google services for the local demo. Nothing here reaches Google or a real inbox.</p></header>
<main><!--flash-->
<section><h2>Start here</h2>
  <p>Open DRDB at <a href="http://localhost:5173/#/appointment" target="_blank">http://localhost:5173</a> and sign in as <code>demo.admin@example.org</code> / <code>drdb-demo</code> (Admin, Lab A).
  <code>priya.natarajan@example.org</code>, <code>jonah.feld@example.org</code> and <code>amara.okafor@example.org</code> are Lab A researchers with the same password.</p>
  <div class="row">
    <form class="inline" method="post" action="/demo/run/offers"><button>Poll offer forms now</button></form>
    <form class="inline" method="post" action="/demo/run/replies"><button>Sync Gmail replies now</button></form>
    <form class="inline" method="post" action="/demo/fault"><input type="hidden" name="value" value="${s.faults.nextGmailSend ? "" : "timeout"}">
      <button class="ghost">${s.faults.nextGmailSend ? "Cancel the simulated failure" : "Make the next Gmail send time out"}</button></form>
    ${s.faults.nextGmailSend ? '<span class="tag amber">next send will fail</span>' : ""}
  </div>
  <p class="muted">The server also runs these on its normal schedule (offers every 10 min, replies every 5 min).</p>
</section>

<section><h2>Text messages</h2>
  <p class="muted">Texts are kept in memory only and are cleared when the server restarts. Text back as a family number to either lab number; a <code>STOP</code> blocks that number for every lab.</p>
  <table><tr><th>Phone</th><th>Texts</th></tr>${textRows || '<tr><td colspan="2" class="muted">No texts yet.</td></tr>'}</table>
  <h3>Text back as a family</h3>
  <form method="post" action="/demo/texts/inbound" class="row">
    <input type="text" name="from" placeholder="Family number, e.g. 416-555-0101" size="18">
    <select name="to">${labNumberOptions}</select>
    <input type="text" name="body" size="40" placeholder="Message text"><button>Text the lab</button>
  </form>
  <form method="post" action="/demo/texts/inbound" class="row" style="margin-top:8px">
    <input type="text" name="from" placeholder="Family number" size="18"><select name="to">${labNumberOptions}</select>
    <input type="hidden" name="body" value="STOP"><button class="ghost">STOP</button>
  </form>
  <form method="post" action="/demo/texts/inbound" class="row" style="margin-top:8px">
    <input type="text" name="from" placeholder="Family number" size="18"><select name="to">${labNumberOptions}</select>
    <input type="hidden" name="body" value="START"><button class="ghost">START</button>
  </form>
  <div class="row" style="margin-top:10px">
    <form class="inline" method="post" action="/demo/texts/fail-next"><button class="ghost">Make the next text fail</button></form>
    <form class="inline" method="post" action="/demo/run/texts"><button>Run text sync</button></form>
  </div>
</section>

<section><h2>WhatsApp messages</h2>
  <p class="muted">WhatsApp goes to the in-memory fake Meta in <code>fakeWhatsApp.js</code>, never to Meta. Messages are saved in DRDB; write back as a family number to either lab number, and a <code>STOP</code> blocks that number for every lab and both channels.</p>
  <table><tr><th>Phone</th><th>WhatsApp messages</th></tr>${waRows || '<tr><td colspan="2" class="muted">No WhatsApp messages yet.</td></tr>'}</table>
  <h3>Write back as a family</h3>
  <form method="post" action="/demo/whatsapp/inbound" class="row">
    <input type="text" name="from" placeholder="Family number, e.g. 416-555-0101" size="18">
    <select name="to">${waNumberOptions}</select>
    <input type="text" name="body" size="40" placeholder="Message text"><button>Message the lab</button>
  </form>
  <form method="post" action="/demo/whatsapp/inbound" class="row" style="margin-top:8px">
    <input type="text" name="from" placeholder="Family number" size="18"><select name="to">${waNumberOptions}</select>
    <input type="hidden" name="body" value="STOP"><button class="ghost">STOP</button>
  </form>
  <form method="post" action="/demo/whatsapp/status" class="row" style="margin-top:10px">
    <input type="text" name="phone" placeholder="Family number" size="18">
    <select name="status"><option value="delivered">Mark last message delivered</option><option value="failed">Mark last message failed</option></select>
    <button class="ghost">Record status</button>
  </form>
  <form method="post" action="/demo/whatsapp/fail-next" class="row" style="margin-top:8px">
    <button class="ghost">Make the next WhatsApp send fail</button>
  </form>
</section>

<section><h2>Offer forms (the family's Google Forms)</h2>
  <table><tr><th>Schedule</th><th>Offer</th><th>Times offered</th><th>Answers</th><th></th></tr>${formRows || '<tr><td colspan="5" class="muted">No forms yet.</td></tr>'}</table>
  <p class="muted">After answering, press <em>Poll offer forms now</em> so DRDB reads the answer.</p>
</section>

<section><h2>Lab mailboxes</h2><div class="row">${tabs}</div>
  <p class="muted">${esc(account || "")}: newest conversations first. After delivering a family reply, press <em>Sync Gmail replies now</em>.</p>
  ${mail || '<p class="muted">No mail yet.</p>'}
</section>

<div class="grid">
<section><h2>Room calendars</h2>
  <p class="muted">Busy entries you add here, DRDB bookings and the tentative holds DRDB adds for offered times (newest first). Offering a time that overlaps a busy entry shows a room warning.</p>
  <table><tr><th>Entry</th><th>Calendar</th><th>When</th><th></th></tr>${blocks}${events}</table>
  <h3>Add a busy entry</h3>
  <form method="post" action="/demo/calendar" class="row">
    <select name="calendarId">${calendarIds}</select>
    <input type="text" name="start" placeholder="2026-12-21 13:00" size="16"><input type="text" name="hours" value="1" size="3"> h
    <input type="text" name="summary" placeholder="Summary" size="14"><button>Add</button>
  </form>
</section>
<section><h2>Activity</h2><table>${s.log.slice(0, 25).map((l) => `<tr><td class="muted" style="white-space:nowrap">${esc(ago(Date.parse(l.at)))}</td><td>${esc(l.text)}</td></tr>`).join("")}</table></section>
</div>
</main>`, req.query.flash));
});

const back = (res, flash, lab) => res.redirect(`/demo/?${lab ? `lab=${lab}&` : ""}flash=${encodeURIComponent(flash)}`);
const labOf = (messageId) => {
  const m = fake.state.messages.find((x) => x.id === messageId);
  return m && require("../api/models/DRDB").lab.findOne({ where: { Email: m.account } }).then((l) => l?.id);
};

router.post("/run/offers", async (req, res) => {
  try {
    await require("../api/services/scheduleTimeOfferService").pollAll();
    back(res, "Offer forms polled. Responses are now in DRDB.");
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/texts/inbound", async (req, res) => {
  try {
    const { normalizeCanadianPhone } = require("../api/services/sms/phone");
    const from = normalizeCanadianPhone(req.body.from);
    const to = String(req.body.to || "").trim();
    const body = String(req.body.body || "").trim();
    if (!from || !to || !body) return back(res, "Error: a family number, a lab number and a message are needed.");
    const created = require("./fakeTwilio").addInbound({ from, to, body });
    const result = await require("../api/services/sms/ingest").ingestInbound({ sid: created.sid, from, to, body, at: new Date(created.dateCreated) });
    back(res, result === "saved" ? `Text from ${from} saved.` : `Text from ${from} was ${result}.`);
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/whatsapp/inbound", async (req, res) => {
  try {
    const { normalizeWhatsAppNumber } = require("../api/services/whatsapp/config");
    const phone = normalizeWhatsAppNumber(req.body.from);
    const phoneNumberId = String(req.body.to || "").trim();
    const body = String(req.body.body || "").trim();
    if (!phone || !phoneNumberId || !body) return back(res, "Error: a family number, a lab number and a message are needed.");
    const sender = await require("../api/models/DRDB").whatsappSender.findOne({ where: { phoneNumberId } });
    if (!sender) return back(res, "Error: that lab WhatsApp number is not set up.");
    const result = await require("../api/services/sms/ingest").ingestWhatsAppInbound({
      id: `wamid.panel.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`,
      from: phone.replace(/^\+/, ""), body, sender, at: new Date(),
    });
    back(res, result === "saved" ? `WhatsApp message from ${phone} saved.` : `WhatsApp message from ${phone} was ${result}.`);
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/whatsapp/status", async (req, res) => {
  try {
    const { normalizeWhatsAppNumber } = require("../api/services/whatsapp/config");
    const phone = normalizeWhatsAppNumber(req.body.phone);
    const status = req.body.status;
    if (!phone || !["delivered", "failed"].includes(status)) return back(res, "Error: a family number and a status are needed.");
    const model = require("../api/models/DRDB");
    const message = await model.smsMessage.findOne({ where: { channel: "whatsapp", direction: "out", toNumber: phone, whatsappId: { [require("sequelize").Op.ne]: null } }, order: [["id", "DESC"]] });
    if (!message) return back(res, "Error: no WhatsApp message to that number yet.");
    const sender = await model.whatsappSender.findByPk(message.senderId);
    await require("../api/services/sms/delivery").recordStatus({
      reference: message.reference, sid: message.whatsappId, status,
      errorCode: status === "failed" ? 131047 : undefined, channel: "whatsapp", sender,
    });
    back(res, `Last WhatsApp message to ${phone} marked ${status}.`);
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/whatsapp/fail-next", (req, res) => {
  require("./fakeWhatsApp").failNextSend();
  back(res, "The next WhatsApp send will fail.");
});

router.post("/texts/fail-next", (req, res) => {
  require("./fakeTwilio").simulateFailedDelivery();
  back(res, "The next text will fail delivery.");
});

router.post("/run/texts", async (req, res) => {
  try {
    await require("../api/services/sms/reconcile").syncAll();
    back(res, "Text sync run.");
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/run/replies", async (req, res) => {
  try {
    await require("../api/services/familyEmailTracking").syncEnabledLabs();
    back(res, "Gmail replies synced.");
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/fault", (req, res) => {
  fake.setFault(req.body.value);
  back(res, req.body.value ? "The next Gmail send will time out, so DRDB cannot tell whether it was accepted." : "Simulated failure cancelled.");
});

router.post("/mail/:id/reply", async (req, res) => {
  try {
    fake.familyReply(req.params.id, req.body.kind, req.body.body?.trim());
    back(res, "Delivered to the lab inbox. Press Sync Gmail replies now (or wait for the 5-minute job).", await labOf(req.params.id));
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/calendar", (req, res) => {
  const moment = require("moment-timezone");
  const start = moment.tz(req.body.start, "YYYY-MM-DD HH:mm", true, process.env.TIMEZONE || "America/Toronto");
  if (!start.isValid()) return back(res, "Error: use the format YYYY-MM-DD HH:mm.");
  fake.addBlock({ calendarId: req.body.calendarId, start: start.toISOString(), end: start.clone().add(Number(req.body.hours) || 1, "hours").toISOString(), summary: req.body.summary });
  back(res, "Busy entry added.");
});

router.post("/calendar/:id/delete", (req, res) => {
  fake.removeBlock(req.params.id);
  back(res, "Busy entry removed.");
});

// The family's view of the offer form: every item on one page, in form order,
// as Google Forms shows it.
router.get("/forms/:formId", (req, res) => {
  const form = fake.state.forms[req.params.formId];
  if (!form) return res.status(404).send(page("Form not found", "<main><section><h2>This form does not exist.</h2></section></main>"));
  const prefill = req.query[`entry.${form.entryId}`];
  const field = (item) => {
    const name = `q_${item.questionId}`;
    const heading = `<h2 style="margin-top:18px">${esc(item.title)}${item.required ? " *" : ""}</h2>`;
    if (item.kind === "choice") {
      return heading + [...form.labels, fake.NONE_LABEL].map((label) => `<label style="display:block;margin:8px 0">
        <input type="radio" name="label" value="${esc(label)}" ${label === prefill ? "checked" : ""} required> ${esc(label)}</label>`).join("");
    }
    if (item.kind === "text") return `<h3 style="margin-top:22px">${esc(item.title)}</h3><p class="muted">${esc(item.description)}</p>`;
    if (item.kind === "date") return `${heading}<input type="date" name="${name}">`;
    if (item.kind === "time") return `${heading}<input type="time" name="${name}">`;
    return `${heading}<textarea name="${name}" rows="3" style="width:100%"></textarea>`;
  };
  const closed = !form.accepting;
  res.send(page(form.title, `
<header style="background:#673ab7"><h1>${esc(form.title)}</h1><p>Google Forms (simulated for the DRDB demo)</p></header>
<main style="max-width:680px"><section>
  ${closed ? '<h2>This form is no longer accepting responses.</h2><p class="muted">The lab closed it, or it expired.</p>' : `
  <p>${esc(form.description)}</p>
  ${form.pageBreaks ? `<p class="flash err">This form has ${form.pageBreaks} page break(s); families would need to press Next.</p>` : ""}
  <form method="post" action="/demo/forms/${form.formId}">
    ${form.items.map(field).join("")}
    <p style="margin-top:20px"><button style="background:#673ab7;border-color:#673ab7">Submit</button></p>
  </form>`}
  <p class="muted"><a href="/demo/">Back to the demo control panel</a></p>
</section></main>`));
});

router.post("/forms/:formId", (req, res) => {
  try {
    const values = Object.fromEntries(Object.entries(req.body)
      .filter(([key]) => key.startsWith("q_")).map(([key, value]) => [key.slice(2), String(value).trim()]));
    fake.submitResponse(req.params.formId, { label: req.body.label, values });
    res.send(page("Response recorded", `<header style="background:#673ab7"><h1>Your response has been recorded.</h1></header>
<main style="max-width:680px"><section><p>The lab will contact you to confirm your appointment.</p>
<form method="post" action="/demo/run/offers"><button>Poll offer forms now (as the server would)</button></form>
<p class="muted"><a href="/demo/">Back to the demo control panel</a></p></section></main>`));
  } catch (error) {
    res.status(400).send(page("Error", `<main><section><h2>${esc(error.message)}</h2><a href="/demo/forms/${esc(req.params.formId)}">Back</a></section></main>`));
  }
});

module.exports = router;
