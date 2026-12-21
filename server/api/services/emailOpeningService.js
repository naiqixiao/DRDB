const model = require("../models/DRDB");
const { activeMoments, composeOpening, todayParts } = require("../utils/emailOpenings");
const { poolsFor } = require("./openingVariantService");

// Both loaders must never block an email: on any error they return no opening.

async function build({ audience, facts, timeZone, seedBase }) {
  const now = new Date();
  const today = todayParts(now, timeZone);
  const moments = activeMoments({ audience, facts, now, timeZone }).map(({ moment }) => moment);
  const pools = await poolsFor(moments);
  const seed = `${seedBase}|${today.year}-${today.month}-${today.day}`;
  return composeOpening({ audience, facts, now, timeZone, seed, pools });
}

async function openingForFamilyReminder(schedule, timeZone) {
  try {
    const where = { FK_Family: schedule.FK_Family, Status: "Confirmed", Completed: 1 };
    const [completedVisits, lastVisit] = await Promise.all([
      model.schedule.count({ where }),
      model.schedule.findOne({ where, attributes: ["AppointmentTime"], order: [["AppointmentTime", "DESC"]] }),
    ]);
    const lastTime = lastVisit && lastVisit.AppointmentTime ? new Date(lastVisit.AppointmentTime).getTime() : null;
    const facts = {
      completedVisits,
      daysSinceLastVisit: lastTime ? Math.floor((Date.now() - lastTime) / 86400000) : null,
      children: (schedule.Appointments || []).map((appointment) => ({
        name: appointment.Child && appointment.Child.Name,
        dob: appointment.Child && appointment.Child.DoB,
      })),
    };
    return await build({ audience: "family", facts, timeZone, seedBase: `family:${schedule.id}` });
  } catch (error) {
    console.warn("Family email opening skipped:", error.message);
    return "";
  }
}

async function openingForExperimenter(experimenter, timeZone) {
  try {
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

module.exports = { openingForFamilyReminder, openingForExperimenter };
