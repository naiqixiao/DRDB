import moment from "moment-timezone";

// Adapt private threads to the same queue, preview and assignment contract as
// Family Communication. Never forward a recipient, mailbox or URL.
export async function inboxRequest({ w, schedules, profile, method, path, p, save }) {
  const threads = w.inbox || [];
  const rows = threads
    .map(t => {
      const schedule = schedules.find(s => s.id === t.id);
      const family = schedule.Family;
      return {
        id: t.id,
        scheduleId: t.id,
        family: family.NamePrimary,
        kind: "parent",
        senderEmail: family.Email,
        savedEmail: family.Email,
        phone: family.Phone,
        status: t.status,
        outcome: t.outcome,
        receivedAt: t.messages[0].at,
        lastReplyAt: t.lastReplyAt,
        appointmentTime: schedule.AppointmentTime,
        assigneeId: t.claimed ? profile.userID : null,
        assignee: t.claimed ? profile.name : null,
        subject: (t.selection ? "Re: " : "") + (t.subject || "Practice appointment"),
        scheduleStatus: schedule.DeferredUntil ? "Follow up " + schedule.DeferredUntil : schedule.Status,
        updatedAt: t.updatedAt,
        task: t.task,
        hasOffer: t.id === 1 && !!w.done.offer
      };
    })
    .sort((a, b) => b.lastReplyAt.localeCompare(a.lastReplyAt));
  if (method === "get" && path === "family-email-replies") {
    const bookings = rows.filter(r => r.status !== "resolved");
    const items =
      p.view === "resolved" ? rows.filter(r => r.status === "resolved") : p.view === "other" ? [] : bookings;
    const timeOffers =
      w.done.offer && !w.done.confirm
        ? [
            {
              scheduleId: 1,
              family: rows.find(t => t.id === 1)?.family,
              sentAt: w.done.offer,
              responded: !!w.response,
              selected: !!w.response,
              chosenTime: w.response ? moment.tz(w.response, w.zone).format("lll") : null
            }
          ]
        : [];
    return { enabled: true, items, bookings, timeOffers, emailUpdatesDisabled: true };
  }
  const match = path.match(/^family-email-replies\/(?:offers\/)?(\d+)(?:\/(preview|schedule|reply))?$/);
  if (!match) throw new Error("Unavailable in practice.");
  const id = Number(match[1]);
  const row = rows.find(t => t.id === id);
  if (!row) throw new Error("This practice conversation is unavailable.");
  if (method === "get" && match[2] === "schedule") {
    const schedule = schedules.find(s => s.id === id);
    if (id === 1 && w.response && !w.done.confirm)
      schedule.offerBooking = {
        offerId: 1,
        slotId: w.slots.indexOf(w.response) + 1,
        start: moment.tz(w.response, w.zone).format("YYYY-MM-DDTHH:mm")
      };
    return schedule;
  }
  if (method === "get" && match[2] === "preview") {
    const messages = threads.find(t => t.id === id).messages;
    const latest = messages.filter(m => m.from === "parent").at(-1);
    return {
      subject: row.subject,
      from: row.senderEmail,
      receivedAt: latest.at,
      text: latest.text,
      history: messages.filter(m => m !== latest),
      replyId: row.lastReplyAt,
      compose:
        row.status === "resolved"
          ? null
          : {
              scheduleId: id,
              assigneeId: row.assigneeId,
              from: "practice@example.invalid",
              recipient: row.senderEmail,
              subject: "Re: " + row.subject.replace(/^Re: /, "")
            }
    };
  }
  if (method === "patch" && !match[2]) {
    await save({ action: "mail", visitId: id, op: p.action, lastReplyAt: p.lastReplyAt, outcome: p.outcome });
    return {};
  }
  if (method === "post" && match[2] === "reply") {
    await save({
      action: "mail",
      visitId: id,
      op: "reply",
      lastReplyAt: p.replyId,
      message: p.text,
      afterSend: p.afterSend
    });
    return { sent: true, updated: true };
  }
  throw new Error("Unsupported practice reply action.");
}
