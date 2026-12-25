// Legacy schedules can lose all appointments during rescheduling.
export function visibleSchedules(schedules) {
  return (schedules ?? []).filter(s => s.Appointments?.length > 0 || s.SnapshotStudyId != null);
}

export function participationStats(schedules) {
  const stats = {
    Total: 0,
    Completed: 0,
    "No Show": 0,
    Cancelled: 0,
    Rejected: 0,
    Confirmed: 0,
    TBD: 0,
    Rescheduling: 0,
  };
  stats.Total = schedules.length;
  for (const schedule of schedules) {
    const status = schedule.Status === "Confirmed" && schedule.Completed ? "Completed" : schedule.Status;
    if (Object.hasOwn(stats, status) && status !== "Total") stats[status]++;
  }
  return stats;
}

export function timelineChildNames(schedule) {
  const children = (schedule.Appointments ?? []).map(app => app.Child);
  if (!children.length && schedule.SnapshotChildId != null) {
    children.push(schedule.Family?.Children?.find(
      child => String(child.id) === String(schedule.SnapshotChildId)
    ));
  }
  const names = children.filter(child => child?.Name).map(child => {
    const firstName = child.Name.split(" ")[0];
    return child.IdWithinFamily ? `${firstName} (${child.IdWithinFamily})` : firstName;
  });
  return [...new Set(names)].join(", ");
}
