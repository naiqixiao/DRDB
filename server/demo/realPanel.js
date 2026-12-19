// Control panel for the real-Google demo at http://localhost:3000/demo/.
// Shows the connection state, links Lab A's rooms to a real calendar, and runs
// the offer poll and Gmail reply sync on demand. Local requests only.
const fs = require("fs");
const path = require("path");
const express = require("express");
const { readPrepared, RUNTIME } = require("./install");
const roomCalendars = require("./roomCalendars");

const router = express.Router();
router.use((req, res, next) => {
  const ip = req.socket.remoteAddress || "";
  if (!/^(::1|127\.|::ffff:127\.)/.test(ip)) return res.status(403).send("The demo panel only answers local requests.");
  next();
});
router.use(express.urlencoded({ extended: false }));

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const when = (d) => (d ? new Date(d).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "");
const CSS = `body{margin:0;font:14px/1.5 system-ui,-apple-system,sans-serif;color:#0f172a;background:#f8fafc}
header{background:#b91c1c;color:#fff;padding:18px 28px}header h1{margin:0;font-size:20px}header p{margin:4px 0 0;opacity:.9}
main{max-width:1100px;margin:0 auto;padding:20px 28px 60px}section{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:16px 20px;margin:0 0 18px}
h2{font-size:16px;margin:0 0 10px}table{width:100%;border-collapse:collapse}td,th{padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top}
th{font-size:12px;color:#64748b;text-transform:uppercase}button{font:inherit;border:1px solid #1e40af;background:#1e40af;color:#fff;border-radius:6px;padding:5px 12px;cursor:pointer}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}form{display:inline}.ok{color:#15803d;font-weight:600}.bad{color:#b91c1c;font-weight:600}.muted{color:#64748b}
.flash{background:#dcfce7;border:1px solid #86efac;padding:8px 14px;border-radius:8px;margin-bottom:16px}.flash.err{background:#fee2e2;border-color:#fca5a5}code{background:#f1f5f9;padding:1px 5px;border-radius:4px}`;

const back = (res, flash) => res.redirect(`/demo/?flash=${encodeURIComponent(flash)}`);

router.get("/", async (req, res) => {
  const model = require("../api/models/DRDB");
  const prepared = readPrepared();
  const lab = await model.lab.findByPk(prepared.labAId, { attributes: ["id", "LabName", "Email"] });
  const connected = fs.existsSync(path.join(RUNTIME, `api/google/labs/lab${lab.id}/token.json`));
  const rooms = await model.testingRoom.findAll({ where: { FK_Lab: lab.id }, attributes: ["id", "name", "calendarId"] });
  const offers = await model.scheduleTimeOffer.findAll({ where: { labId: lab.id }, order: [["id", "DESC"]], limit: 20 });
  const mailboxes = await model.familyEmailMailbox.findAll({ where: { labId: lab.id } });
  const replies = await model.familyEmailReply.count({ where: { labId: lab.id } });
  const flash = req.query.flash;
  const link = roomCalendars.last;
  const linkNote = (room) => {
    const result = link.results.find((r) => r.calendarId === room.calendarId && r.room === room.name);
    return result ? ` <span class="muted">${esc(result.action)}: ${esc(result.summary)}</span>` : "";
  };

  res.send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>DRDB real-Google demo</title><style>${CSS}</style></head><body>
<header><h1>DRDB demo: real Google</h1><p>Offers create real Google Forms and emails really send, from the account you connect. Families: <b>${esc(prepared.familyEmail)}</b>. Staff: <b>${esc(prepared.staffEmail)}</b> plus-addresses.</p></header>
<main>${flash ? `<div class="flash${String(flash).startsWith("Error") ? " err" : ""}">${esc(flash)}</div>` : ""}
<section><h2>1. Connect Lab A's Google account</h2>
  <p>${connected ? `<span class="ok">Connected</span> as <code>${esc(lab.Email)}</code>.` : `<span class="bad">Not connected.</span> Sign in at <a href="http://localhost:5173" target="_blank">http://localhost:5173</a> as a Lab A account (password <code>drdb-demo</code>), then Settings → connect Google.`}</p>
  <p class="muted">The token is saved in <code>server/demo/runtime-real/</code>, not in <code>server/api/google</code>. After connecting, restart <code>npm run demo:google</code> only if replies are not tracked.</p>
</section>
<section><h2>2. Room calendars</h2>
  <p class="muted">Availability checks read these calendars; bookings and the tentative holds for offered times are added to them.
  Once Lab A is connected, each room gets a calendar the account can write to: one already linked is kept, a calendar named
  "&lt;room&gt; (DRDB demo)" is reused, otherwise one is created. This runs when you connect and each time the demo starts.</p>
  <table><tr><th>Room</th><th>Calendar ID</th></tr>${rooms.map((r) => `<tr><td>${esc(r.name)}</td><td><code>${esc(r.calendarId)}</code>${linkNote(r)}</td></tr>`).join("")}</table>
  ${rooms.length && link.error ? `<p class="bad">Last attempt failed: ${esc(link.error)}</p>` : ""}
  ${link.at ? `<p class="muted">Last checked ${esc(when(link.at))} (${esc(link.reason)}).</p>` : ""}
  <p class="row">${connected ? `<form method="post" action="/demo/rooms/link"><button>Link or create room calendars now</button></form>` : ""}
  <form method="post" action="/demo/rooms" class="row"><input name="calendarId" size="44" placeholder="...@group.calendar.google.com"><button>Use this calendar ID for all rooms</button></form></p>
</section>
<section><h2>3. Run the background jobs now</h2>
  <div class="row"><form method="post" action="/demo/run/offers"><button>Poll offer forms</button></form>
  <form method="post" action="/demo/run/replies"><button>Sync Gmail replies</button></form></div>
  <p class="muted">They also run on their own: offers every 10 min, replies every 5 min.
  Mailbox: ${mailboxes.map((m) => `<code>${esc(m.account || "(unknown)")}</code> last synced ${esc(when(m.lastSuccessAt) || "never")}${m.syncError ? ` <span class="bad">${esc(m.syncError)}</span>` : ""}`).join("; ") || "not synced yet"}. Tracked replies: ${replies}.</p>
</section>
<section><h2>Offers</h2>
  <table><tr><th>Schedule</th><th>Status</th><th>Form</th><th>Created</th></tr>
  ${offers.map((o) => `<tr><td>#${o.FK_Schedule}</td><td>${esc(o.status)} <span class="muted">(form ${esc(o.formState)}, notice ${esc(o.emailState)})</span></td>
    <td>${o.responderUrl ? `<a href="${esc(o.responderUrl)}" target="_blank">family view</a> · <a href="${esc(o.editUrl)}" target="_blank">edit</a>` : ""}</td><td>${esc(when(o.createdAt))}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">None yet. Open a TBD schedule in Lab A and choose Offer times.</td></tr>'}
  </table>
</section>
</main></body></html>`);
});

router.post("/rooms", async (req, res) => {
  const calendarId = String(req.body.calendarId || "").trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(calendarId)) return back(res, "Error: enter a calendar ID such as name@gmail.com or ...@group.calendar.google.com.");
  const model = require("../api/models/DRDB");
  const [count] = await model.testingRoom.update({ calendarId }, { where: { FK_Lab: readPrepared().labAId } });
  back(res, `Linked ${count} Lab A room(s) to ${calendarId}.`);
});

router.post("/rooms/link", async (req, res) => {
  const result = await roomCalendars.runForLab(readPrepared().labAId, "button");
  if (result.error) return back(res, `Error: ${result.error}`);
  const counts = ["created", "linked", "kept"].map((a) => `${result.results.filter((r) => r.action === a).length} ${a}`);
  back(res, `Room calendars: ${counts.join(", ")}.`);
});

router.post("/run/offers", async (req, res) => {
  try {
    await require("../api/services/scheduleTimeOfferService").pollAll();
    back(res, "Offer forms polled.");
  } catch (error) { back(res, `Error: ${error.message}`); }
});

router.post("/run/replies", async (req, res) => {
  try {
    await require("../api/services/familyEmailTracking").syncEnabledLabs();
    back(res, "Gmail replies synced. Any sync error is shown under step 3.");
  } catch (error) { back(res, `Error: ${error.message}`); }
});

module.exports = router;
