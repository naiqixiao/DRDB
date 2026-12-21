// Run from server/ with optional output path. Only generic prompts leave the process.
require("dotenv").config({ path: require("path").join(__dirname, "../.env"), quiet: true });
require("../api/services/aiSettings").initialize();
const moment = require("moment-timezone");
const { MOMENT_BY_ID, familyOpening } = require("../api/utils/emailOpenings");
const { variantsFor } = require("../api/services/openingVariantService");
const { buildReminderSample } = require("../api/services/reminderPreviewService");
const { currentProviderInfo, stripHtml } = require("../api/services/aiProvider");

const escape = value => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const samples = [];
function render(title, now, opening) {
  moment.now = () => now.getTime();
  const { htmlBody } = buildReminderSample({
    type: "family-inperson", timeZone: "America/Toronto",
    lab: { id: 1, LabName: "Sample Lab", Email: "lab@example.org" }, opening,
  });
  console.log(title, stripHtml(opening));
  samples.push(`<details ${samples.length ? "" : "open"}><summary>${title} · ${escape(stripHtml(opening)) || "Original reminder"}</summary>
    <iframe title="${title}" sandbox srcdoc="${escape(htmlBody)}"></iframe></details>`);
}

async function main() {
  process.env.EMAIL_OPENINGS_ENABLED = "true";
  process.env.AI_OPENING_ENABLED = "true";
  process.env.AI_OPENING_PROVIDER = "local";
  const { model } = currentProviderInfo("local");
  console.log(model);
  for (const [id, month] of [["winterHoliday", 12], ["spring", 4], ["summer", 7], ["backToSchool", 9]]) {
    const start = Date.now();
    const pool = await variantsFor(MOMENT_BY_ID[id]);
    console.log(id, Date.now() - start, "ms", pool);
    if (!pool.length) { process.exitCode = 1; continue; }
    const now = new Date(Date.UTC(2027, month - 1, month === 12 ? 21 : 8, 16));
    for (let seed = 0; seed < 100; seed++) {
      const opening = familyOpening({ now, timeZone: "America/Toronto", seed, pools: { [id]: pool } });
      if (!pool.includes(stripHtml(opening))) continue;
      render("Local AI", now, opening);
      break;
    }
  }
  const now = new Date("2027-06-13T16:00:00Z");
  render("Birthday", now, familyOpening({ now, facts: { children: [{ name: "Liam", dob: "2024-06-15" }] } }));
  render("First visit", now, familyOpening({ now, facts: { completedVisits: 0 } }));
  render("Returning family", now, familyOpening({ now, facts: { completedVisits: 2, daysSinceLastVisit: 200 } }));
  render("Repeat thanks", now, familyOpening({ now, facts: { completedVisits: 4 } }));
  render("During cooldown", now, "");
  if (process.argv[2]) require("fs").writeFileSync(process.argv[2], `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>DRDB · Family reminder samples</title>
    <style>body{font:16px/1.5 system-ui;color:#243536;max-width:850px;margin:3rem auto;padding:0 16px}h1{font:2rem Georgia}details{border-top:1px solid #dce2df}summary{cursor:pointer;padding:16px 0;color:#245c54}iframe{width:100%;height:850px;border:none}</style>
    <h1>Family reminder samples</h1><p>Fictional bookings · ${escape(model)} generated the seasonal lines. Personal milestones use handwritten text. Open a row to see the email.</p>
    ${samples.join("")}</html>`, { flag: "wx" });
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
