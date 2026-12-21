const moment = require("moment-timezone");
const { requireInput, text } = require("./scenarios");

// Each message belongs to one seeded schedule. Never look up a production
// message, mailbox, person or appointment using these workspace-local IDs.
const requests = [
  [
    1,
    "confirm",
    "Finding a time to visit",
    "We'd like to participate. Could you offer three available times? I'll pick one and wait for your confirmation."
  ],
  [
    2,
    "move",
    "Can we change our appointment?",
    "My shift has changed and we can't make our original appointment. Could you move it to another available hour? We're flexible on the day."
  ],
  [
    3,
    "cancel",
    "Please cancel our visit",
    "We're moving away and won't be able to attend. Please cancel this booking. We don't need a replacement date."
  ],
  [
    10,
    "defer",
    "Could we catch up later?",
    "We're away at the moment. We're still interested, but could you put this invitation on hold and make a note to contact us again later?"
  ],
  [
    13,
    "missed",
    "Sorry we missed our visit",
    "We missed our appointment yesterday because our car broke down. Please record that we couldn't attend and arrange a follow-up call."
  ]
];

function syncInbox(w, input = {}) {
  if (!w?.curriculum || !w.studyId) return;
  const now = new Date().toISOString();
  const initial =
    input.action === "setup"
      ? moment.tz(w.zone)
      : moment
          .tz(w.busy, w.zone)
          .subtract(2, "days")
          .startOf("day");
  w.inbox ||= [];
  for (const [id, task, subject, body] of requests) {
    const v = w.visits.find(row => row.id === id);
    if (!v) continue;
    let thread = w.inbox.find(t => t.id === id);
    const replay = input.action === "retry" && input.scenario === task;
    if (!thread || replay) {
      const receivedAt = replay
        ? now
        : initial
            .clone()
            .subtract(id, "minutes")
            .toISOString();
      const child = w.families.find(f => f.id === v.familyId).children[v.child];
      const fresh = {
        id,
        task,
        subject,
        status: "new",
        claimed: false,
        lastReplyAt: receivedAt,
        messages: [
          {
            at: receivedAt,
            from: "parent",
            text: "Hi,\n\n" + body + "\n\nThanks,\n" + child.name + "'s parent"
          }
        ]
      };
      if (thread) w.inbox[w.inbox.indexOf(thread)] = fresh;
      else w.inbox.push(fresh);
      thread = fresh;
    }
    if (id === 1 && w.response && thread.selection !== w.response) {
      // Workspaces started before the inbox existed need a stable reply ID on reload.
      const received = input.action ? now : w.done.offer || thread.lastReplyAt;
      thread.selection = w.response;
      thread.messages.push({
        at: received,
        from: "parent",
        text:
          "Thanks for the options! " +
          moment.tz(w.response, w.zone).format("dddd, MMMM D [at] h:mm A z") +
          " works for us. Please confirm that time."
      });
      thread.lastReplyAt = received;
      thread.status = "new";
    }
    if (w.done[task] && !thread.updatedAt) {
      thread.updatedAt = w.done[task];
      thread.status = "in-progress";
    }
  }
}

function handleReply(w, input) {
  syncInbox(w);
  const thread = w.inbox?.find(t => t.id === input.visitId);
  requireInput(
    thread && thread.status !== "resolved" && thread.lastReplyAt === input.lastReplyAt,
    "This conversation changed. Refresh Family replies.",
    409
  );
  switch (input.op) {
    case "claim":
      thread.claimed = true;
      thread.status = "in-progress";
      return;
    case "release":
      thread.claimed = false;
      thread.status = "new";
      return;
    case "waiting":
      requireInput(thread.claimed, "Claim this reply first.");
      thread.status = "waiting";
      return;
    case "reply":
      requireInput(thread.claimed, "Claim this reply first.");
      requireInput(
        ["in-progress", "waiting", "answered"].includes(input.afterSend),
        "Choose a follow-up status."
      );
      if (input.afterSend === "answered")
        requireInput(thread.updatedAt, "Update the linked appointment before resolving the reply.");
      thread.messages.push({
        at: new Date().toISOString(),
        from: "trainee",
        text: text(input.message, 10000)
      });
      if (input.afterSend !== "answered") {
        thread.status = input.afterSend;
        return;
      }
      thread.outcome = "answered";
      break;
    case "resolved":
      requireInput(thread.updatedAt, "Update the linked appointment before resolving the reply.");
      requireInput(
        ["appointment-updated", "answered"].includes(input.outcome),
        "This message requires an appointment update."
      );
      thread.outcome = input.outcome;
      break;
    default:
      requireInput(false, "Unknown practice reply action.");
  }
  thread.status = "resolved";
  thread.claimed = true;
}
module.exports = { syncInbox, handleReply };
