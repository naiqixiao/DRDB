import moment from "moment-timezone";

export const visitEmail = type => ["Confirmation", "ScheduleUpdate", "Reminder"].includes(type);

export function visitTime(value, zone) {
  if (!value) return null;
  const time = zone ? moment.tz(value, zone) : moment(value);
  return time.format("YYYY-MM-DDTHH:mm:ss");
}

// Never let a passive refresh authorize the previous booking's wording.
export function requiresRebuild(info, booking, emailType, time, zone) {
  if (booking && info.booking !== booking) return true;
  return visitEmail(emailType) && (info.status !== "Confirmed" || info.completed ||
    !info.appointmentTime || visitTime(time, zone) !== visitTime(info.appointmentTime, zone));
}

export function canSuggestSubject(conversation, pending) {
  return !pending && conversation?.mode === "new" && !conversation.locked;
}
