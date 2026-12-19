// Real-Google demo: every address DRDB could email must be one you chose at
// reset. Checked before the server starts, so a database that was seeded some
// other way never sends real mail to fictional or real people.
const { Op } = require("sequelize");

function staffPattern(staffEmail) {
  const [local, domain] = staffEmail.toLowerCase().split("@");
  return (address) => {
    if (!isMailbox(address)) return false;
    const [l, d] = address.toLowerCase().split("@");
    return d === domain && (l === local || l.startsWith(`${local}+`));
  };
}

async function findUnredirected(model, prepared) {
  const family = prepared.familyEmail.toLowerCase();
  const isStaff = staffPattern(prepared.staffEmail);
  const families = await model.family.findAll({
    where: { Email: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] } }, attributes: ["id", "Email"],
  });
  const people = await model.personnel.findAll({ attributes: ["id", "Email", "Calendar"] });
  return [
    ...families.filter((f) => f.Email.trim().toLowerCase() !== family).map((f) => `Family ${f.id}: ${f.Email}`),
    ...people.filter((p) => !isStaff(p.Email) || (p.Calendar && !isStaff(p.Calendar)))
      .map((p) => `Personnel ${p.id}: ${p.Email} / ${p.Calendar}`),
  ];
}

// Only accept simple mailboxes and the display-name format produced by DRDB.
// A changed family record or manually edited CC must not bypass the startup check.
function isMailbox(value) {
  return typeof value === "string" && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
}

function checkRecipients(prepared, options) {
  const path = new URL(options.url).pathname;
  const gmail = /\/messages\/send$/.test(path);
  const calendar = /\/calendars\/[^/]+\/events(?:\/[^/]+)?$/.test(path);
  if (!gmail && !calendar) return;
  const staff = staffPattern(prepared.staffEmail);
  const allow = address => {
    if (!isMailbox(address) || !(staff(address) || address.toLowerCase() === prepared.familyEmail.toLowerCase())) {
      throw new Error("Demo delivery blocked. Use only the addresses chosen at demo reset.");
    }
  };
  const raw = options.data ?? options.body;
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (calendar) {
    for (const attendee of data?.attendees || []) allow(attendee.email);
    return;
  }
  const headers = Buffer.from(data?.raw || "", "base64url").toString("utf8")
    .split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, " ");
  let found = false;
  for (const line of headers.split(/\r?\n/)) {
    const match = /^(?:to|cc|bcc):\s*(.*)$/i.exec(line);
    if (!match) continue;
    // Quoted display names can contain commas.
    for (const entry of match[1].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
      const text = entry.trim();
      const named = /^[^<>@]*<([^<>]+)>$/.exec(text);
      allow(named ? named[1] : text);
      found = true;
    }
  }
  if (!found) throw new Error("Demo delivery blocked. No verified recipients.");
}

function guardGoogleRequests(prepared) {
  const proto = require("googleapis").google.auth.OAuth2.prototype;
  const request = proto.request;
  proto.request = function (options, ...args) {
    checkRecipients(prepared, options);
    return request.call(this, options, ...args);
  };
}

module.exports = { findUnredirected, staffPattern, isMailbox, checkRecipients, guardGoogleRequests };
