// The private schedule is the source of truth. Rebuild events on each revision
// so retries, cancellations and resets cannot leave orphaned room reservations.
const hour = 3600000;
export const eventId = id => "practice-visit-" + id;
export function roomEvents(w) {
  const events = [];
  const add = (start, fields) => {
    if (!start || !Number.isFinite(Date.parse(start))) return;
    events.push({ start, end: new Date(Date.parse(start) + hour).toISOString(), ...fields });
  };
  add(w.busy, { id: "practice-room-busy", kind: "calendar", status: "Busy", title: "Room maintenance" });
  for (const visit of w.visits) {
    const family = w.families.find(f => f.id === visit.familyId);
    const assignments = [visit, ...(visit.more || [])].map(a => ({
      study: w.studies.find(s => s.id === a.studyId)?.name,
      staff: w.staff.find(p => p.id === a.staffId)?.name
    }));
    const studies = assignments.map(a => a.study);
    const details = {
      visitId: visit.id,
      family: family.name,
      child: family.children[visit.child].name,
      title: studies.join(" + "),
      studies,
      assignments,
      staff: [...new Set(assignments.map(a => a.staff).filter(Boolean))].join(", ")
    };
    if (visit.status === "Confirmed") {
      add(visit.time, {
        ...details,
        id: eventId(visit.id),
        kind: "appointment",
        status: visit.completed ? "Completed" : "Confirmed"
      });
    } else if (visit.id === 1 && !w.done.confirm) {
      const holds = w.awaiting ? w.slots : w.response ? [w.response] : [];
      holds.forEach(start =>
        add(start, {
          ...details,
          id: "practice-hold-" + start,
          kind: "offer",
          status: w.awaiting ? "Tentative" : "Family selected"
        })
      );
    }
  }
  return events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

export function availability(events, start, visitId, minutes = 60) {
  const from = Date.parse(start);
  if (!Number.isFinite(from)) return { state: "unknown", conflicts: [] };
  const conflicts = events
    .filter(
      e =>
        (e.visitId == null || e.visitId !== visitId) &&
        Date.parse(e.start) < from + minutes * 60000 &&
        Date.parse(e.end) > from
    )
    .map(e => ({ ...e, status: e.kind === "offer" && e.status === "Family selected" ? "chosen" : e.status }));
  return { state: conflicts.length ? "unavailable" : "full", conflicts };
}
