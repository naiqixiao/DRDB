// Derives what a schedule's outcome means for re-engagement, from its status
// and how it was closed. See docs/family-reengagement-plan.md ("Derived outcome").
//
// outcome is one of:
//   "no-response" — closed automatically while still TBD
//   "declined"    — set to Rejected by staff
//   "unknown"     — Rejected before closure tracking existed; the source cannot be told
//   "other"       — anything else, including other automatic closures

const OUTCOMES = Object.freeze({
  NO_RESPONSE: "no-response",
  DECLINED: "declined",
  UNKNOWN: "unknown",
  OTHER: "other",
});

function deriveScheduleOutcome(schedule) {
  const { Status, ClosedBy, StatusBeforeClosure, Completed } = schedule || {};

  if (Status === "Rejected") {
    if (ClosedBy === "auto-completion") {
      if (StatusBeforeClosure === "TBD") {
        // Usual meaning of TBD; not proof that the invitation was delivered.
        return { outcome: OUTCOMES.NO_RESPONSE, label: "No response recorded", autoClosed: true };
      }
      return {
        outcome: OUTCOMES.OTHER,
        label: StatusBeforeClosure ? `${StatusBeforeClosure} (auto-closed)` : "Auto-closed",
        autoClosed: true,
      };
    }
    if (ClosedBy === "staff") {
      return { outcome: OUTCOMES.DECLINED, label: "Declined", autoClosed: false };
    }
    return { outcome: OUTCOMES.UNKNOWN, label: "Unknown (historical)", autoClosed: false };
  }

  // The UI shows a completed confirmed schedule as "Completed".
  const completed = Completed === true || Number(Completed) === 1;
  const label = Status === "Confirmed" && completed ? "Completed" : (Status || "Unknown");
  return { outcome: OUTCOMES.OTHER, label, autoClosed: false };
}

module.exports = { deriveScheduleOutcome, OUTCOMES };
