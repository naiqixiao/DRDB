// Server copy of client/src/assets/JS/studyEligibility.js `explainIneligibility`.
// Keep the two in step: the client uses its copy to explain why a study cannot
// be offered; the server uses this one where it must not trust the client
// (granting re-engagement exceptions).

const { matchesParticipationRules } = require("./participationRules");

const DAYS_PER_MONTH = 30.5;

function childAgeInDays(child, referenceDate = new Date()) {
  if (!child || !child.DoB) return null;
  const age = Math.floor((referenceDate - new Date(child.DoB)) / (1000 * 60 * 60 * 24));
  return Number.isFinite(age) && age >= 0 ? age : null;
}

// A child fits a study when their age falls inside at least one of its age groups.
function fitsAnyAgeGroup(study, ageInDays) {
  const groups = study?.AgeGroups;
  if (!groups || groups.length === 0) return true; // legacy fallback: no age groups defined
  return groups.some((group) => {
    const min = Number(group.MinAge);
    const max = Number(group.MaxAge);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
    return ageInDays >= min * DAYS_PER_MONTH - 1 && ageInDays <= max * DAYS_PER_MONTH - 1;
  });
}

function matchesCriterion(setting, value) {
  switch (setting) {
    case "Only": return !!Number(value);
    case "Exclude": return !Number(value);
    case "Include": return true;
    default: return false;
  }
}

/**
 * Reasons the child cannot take part in the study (empty = eligible).
 * appointments: all of the child's appointments, each with Schedule { Status, Completed },
 * for the study's participation rules (prerequisites / exclusions).
 * Contact preferences other than online-only are not checked here.
 */
function explainIneligibility(study, child, family, appointments = []) {
  const reasons = [];
  if (!study || !child) return ["Missing study or child data"];

  if (Number(family?.OnlineStudyOnly) === 1 && study.StudyType !== "Online") {
    reasons.push("Family only accepts online studies");
  }

  const ageInDays = childAgeInDays(child);
  if (ageInDays === null) {
    reasons.push("Child has no date of birth");
  } else if (!fitsAnyAgeGroup(study, ageInDays)) {
    reasons.push(`Age ${(ageInDays / DAYS_PER_MONTH).toFixed(1)} mo is outside every age group`);
  }

  if (!matchesParticipationRules(study, appointments)) {
    reasons.push("Participation rules not met (prerequisites/exclusions)");
  }

  let asd;
  switch (study.ASDParticipant) {
    case "Only": asd = Number(child.ASD) === 1; break;
    case "Exclude": asd = !(Number(child.ASD) === 1 || Number(family?.AutismHistory) === 1); break;
    case "Include": asd = true; break;
    default: asd = false;
  }
  if (!asd) reasons.push(`ASD criterion (${study.ASDParticipant || "unset"}) not met`);

  const criteria = [
    ["Hearing loss", study.HearingLossParticipant, child.HearingLoss],
    ["Vision loss", study.VisionLossParticipant, child.VisionLoss],
    ["Premature birth", study.PrematureParticipant, child.PrematureBirth],
    ["Illness", study.IllParticipant, child.Illness],
  ];
  for (const [label, setting, value] of criteria) {
    if (!matchesCriterion(setting, value)) reasons.push(`${label} criterion (${setting || "unset"}) not met`);
  }

  return reasons;
}

module.exports = { explainIneligibility, childAgeInDays, fitsAnyAgeGroup };
