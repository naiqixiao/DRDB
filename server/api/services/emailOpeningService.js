const model = require("../models/DRDB");
const { reserveOpening } = require("./openingFrequency");
const { Op } = require("sequelize");
const { getLabExistsLiteral } = require("./reminderService");
const { activeMoments, composeOpening, todayParts, allowGeneratedWording, LOYAL_FAMILY_VISITS } = require("../utils/emailOpenings");
const { poolsFor } = require("./openingVariantService");
const { isOpeningsEnabled } = require("./emailOpeningSettings");
const { MOCK } = require("../utils/reminderPreviewFixtures");

// Both loaders must never block an email: on any error they return no opening.

async function build({ audience, facts, timeZone, seedBase, now = new Date() }) {
  if (process.env.EMAIL_OPENINGS_ENABLED === "false") return "";
  const today = todayParts(now, timeZone);
  const moments = activeMoments({ audience, facts, now, timeZone }).map(({ moment }) => moment);
  const pools = await poolsFor(moments.filter(moment => allowGeneratedWording(audience, moment)));
  const seed = `${seedBase}|${today.year}-${today.month}-${today.day}`;
  return composeOpening({ audience, facts, now, timeZone, seed, pools });
}

async function openingForFamilyReminder(schedule, timeZone, delivery) {
  try {
    const labId = schedule.Appointments?.[0]?.Study?.Lab?.id;
    if (process.env.EMAIL_OPENINGS_ENABLED === "false" || !Number.isInteger(labId) || !schedule.FK_Family) return "";
    if (!(await isOpeningsEnabled(labId))) return "";
    // Only the latest date and whether the family reached the repeat-visit threshold matter.
    const history = await model.schedule.findAll({
      where: {
        FK_Family: schedule.FK_Family, Status: "Confirmed", Completed: 1,
        AppointmentTime: { [Op.lt]: new Date() }, [Op.and]: getLabExistsLiteral(labId),
      },
      attributes: ["id", "AppointmentTime"], order: [["AppointmentTime", "DESC"]], limit: LOYAL_FAMILY_VISITS,
    });
    const lastVisit = history[0];
    const lastTime = lastVisit && lastVisit.AppointmentTime ? new Date(lastVisit.AppointmentTime).getTime() : null;
    const facts = {
      completedVisits: history.length,
      daysSinceLastVisit: lastTime ? Math.floor((Date.now() - lastTime) / 86400000) : null,
      children: (schedule.Appointments || []).map((appointment) => ({
        id: appointment.Child?.id,
        name: appointment.Child && appointment.Child.Name,
        dob: appointment.Child && appointment.Child.DoB,
      })),
    };
    const now = new Date();
    if (delivery) {
      const [selected] = activeMoments({ audience: "family", facts, now, timeZone });
      if (!selected) return "";
      const event = { id: selected.moment.id, visit: lastVisit?.id, child: selected.vars.childId };
      delivery.reservation = await reserveOpening(labId, schedule.FK_Family, event);
      if (!delivery.reservation) return "";
    }
    return await build({ audience: "family", facts, timeZone, now, seedBase: `family:${schedule.id}` });
  } catch (error) {
    console.warn("Family email opening skipped:", error.message);
    return "";
  }
}

async function openingForExperimenter(experimenter, timeZone) {
  try {
    if (!(await isOpeningsEnabled(experimenter.Lab?.id))) return "";
    const where = { FK_Experimenter: experimenter.id };
    const [primary, second] = await Promise.all([
      model.experimenterAssignment.count({ where }),
      model.experimenterAssignment_2nd.count({ where }),
    ]);
    return await build({
      audience: "student", facts: { assignmentCount: primary + second }, timeZone, seedBase: `student:${experimenter.id}`,
    });
  } catch (error) {
    console.warn("Experimenter email opening skipped:", error.message);
    return "";
  }
}

// ── Settings preview ────────────────────────────────────────────────
// Fictional situations so a lab can see each kind of opener. Never reads family data.
const daysFromNow = (days, yearsAgo) => {
  const date = new Date(Date.now() + days * 86400000);
  date.setUTCFullYear(date.getUTCFullYear() - yearsAgo);
  return date.toISOString().slice(0, 10);
};

const PREVIEW_SCENARIOS = [
  { id: "auto", audience: "family", label: "Family · as it would go out today" },
  { id: "firstVisit", audience: "family", label: "Family · first visit" },
  { id: "birthday", audience: "family", label: "Family · child's birthday this week" },
  { id: "longAbsence", audience: "family", label: "Family · returning after a long break" },
  { id: "auto", audience: "student", label: "Student · as it would go out today" },
  { id: "studentNew", audience: "student", label: "Student · first few studies" },
];

function previewFacts(audience, scenario) {
  if (audience === "student") return { assignmentCount: scenario === "studentNew" ? 2 : 20 };
  const children = [{ name: MOCK.childName, dob: scenario === "birthday" ? daysFromNow(3, 2) : null }];
  if (scenario === "firstVisit") return { completedVisits: 0, children };
  if (scenario === "longAbsence") return { completedVisits: 2, daysSinceLastVisit: 300, children };
  return { completedVisits: 1, daysSinceLastVisit: 30, children };
}

// { opening, enabled }: what the sample would get, plus whether the lab has openings on.
async function previewOpening({ audience, scenario = "auto", labId, timeZone }) {
  try {
    const enabled = await isOpeningsEnabled(labId);
    const opening = await build({
      audience, facts: previewFacts(audience, scenario), timeZone, seedBase: `preview:${audience}:${scenario}`,
    });
    return { opening, enabled };
  } catch (error) {
    console.warn("Email opening preview skipped:", error.message);
    return { opening: "", enabled: true };
  }
}

module.exports = { openingForFamilyReminder, openingForExperimenter, previewOpening, PREVIEW_SCENARIOS };
