const savedId = id => /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id));

export function selectionIsSaved(scheduleId, appointments) {
  return savedId(scheduleId) && appointments.length > 0 && appointments.every(row =>
    savedId(row.id) && String(row.FK_Schedule) === String(scheduleId));
}

// Only use the specific parent from the save result. A mixed save has two independent parents.
export async function resolveSelection(scheduleId, appointments, reload) {
  if (selectionIsSaved(scheduleId, appointments)) return appointments;
  if (!savedId(scheduleId)) return null;
  const saved = await reload(scheduleId);
  if (!saved || String(saved.id) !== String(scheduleId)) return null;
  const rows = saved.Appointments || [];
  if (!selectionIsSaved(scheduleId, rows)) return null;
  if (!appointments.length) return rows;
  const resolved = [];
  for (const appointment of appointments) {
    const matches = rows.filter(row => savedId(appointment.id)
      ? Number(row.id) === Number(appointment.id)
      : Number(row.FK_Child) === Number(appointment.FK_Child) &&
        Number(row.FK_Study) === Number(appointment.FK_Study));
    if (matches.length !== 1) return null;
    resolved.push({ ...appointment, id: matches[0].id, FK_Schedule: matches[0].FK_Schedule });
  }
  return resolved;
}

export function groupDrafts(appointments) {
  const groups = new Map();
  for (const appointment of appointments) {
    const scheduleId = selectionIsSaved(appointment.FK_Schedule, [appointment]) ? appointment.FK_Schedule : null;
    const key = scheduleId === null ? "unsaved" : String(scheduleId);
    if (!groups.has(key)) groups.set(key, { key, scheduleId, appointments: [] });
    groups.get(key).appointments.push(appointment);
  }
  return [...groups.values()];
}

// Capture both identifiers before delivery. The visible draft can change while Gmail responds.
export async function deliverDraft(draft, composer) {
  if (!draft?.scheduleId || String(composer?.scheduleId) !== String(draft.scheduleId) ||
      !selectionIsSaved(draft.scheduleId, draft.appointments)) return null;
  const key = draft.key;
  const offer = composer.offerBlock && Number(composer.timeOffer?.scheduleId) === Number(draft.scheduleId)
    ? composer.timeOffer : null;
  const receipt = { key, withOffer: Boolean(offer), expiresAt: offer?.expiresAt };
  return await composer.sendEmail() ? receipt : null;
}
