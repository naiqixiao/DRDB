export function offerLabel(summary) {
  if (summary.status !== "responded") return "Times offered";
  if (summary.selected === true) return "Family chose a time";
  if (summary.preferred === true) return "Family suggested a time";
  // Before decline-only replies were supported, the API sent only
  // "preferred". Every recorded non-suggestion was a selected slot.
  if (summary.preferred === false) {
    if (summary.selected === undefined) return "Family chose a time";
    if (summary.selected === false) return "No times worked";
  }
  return "Family responded";
}

// Reapply priority when summaries arrive after the list or change during
// polling. Keep the server's deferral order for ordinary follow-ups.
export function prioritizeReplies(rows, summaries) {
  const replies = [];
  const ordinary = [];
  for (const row of rows) {
    (summaries[row.id]?.status === "responded" ? replies : ordinary).push(row);
  }
  const time = row => Date.parse(summaries[row.id].respondedAt) || 0;
  replies.sort((a, b) => time(b) - time(a) || summaries[b.id].id - summaries[a.id].id);
  return replies.concat(ordinary);
}
