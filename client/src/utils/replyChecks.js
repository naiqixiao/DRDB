// Keep the saved badge available even when Google is unreachable.
export function startReplyChecks(check, refresh) {
  let stopped = false;
  let running = false;
  async function tick() {
    if (running || stopped) return;
    running = true;
    try {
      const complete = await check().catch(() => false);
      if (!stopped) await refresh(complete);
    } finally {
      running = false;
    }
  }
  const timer = setInterval(tick, 5 * 60 * 1000);
  tick();
  return {
    refresh: tick,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

// Older servers expose response status only through schedule summaries.
// Count the same eligible rows as Follow-ups without changing the visible search.
export async function countSavedReplies(schedule, offers, trainingMode, isCurrent) {
  const replied = new Set();
  let offset = 0;
  while (isCurrent()) {
    const { data } = await schedule.searchFollowUps({ trainingMode, limit: 100, offset });
    if (!isCurrent()) return;
    const ids = data.schedules.map(row => row.id);
    if (!ids.length) break;
    const { data: summaries } = await offers.summaries(ids);
    for (const id of ids) {
      if (summaries[id]?.status === "responded") replied.add(id);
    }
    offset += ids.length;
    if (!data.pagination?.hasMore) break;
  }
  if (isCurrent()) return replied.size;
}
