// Pure rules for offering appointment times with Google Forms.
// See docs/google-forms-time-slot-offers-plan.md.
const moment = require("moment-timezone");

const NONE_LABEL = "None of these times work";
const SLOT_FORMAT = "YYYY-MM-DDTHH:mm";
const MAX_SLOTS = 3;
const DEFAULT_DURATION = 60;
const RESPONSE_WINDOW_DAYS = 7;
// No Show: the missed-visit email can offer new times directly.
const OPEN_STATUSES = ["TBD", "Rescheduling", "No Show"];
// A stale schedule the auto-completion job rejected. Its offer form stays open
// until expiry, and a response reopens the schedule.
const REACTIVATABLE_STATUSES = ["TBD", "Rescheduling", "No Show"];

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function slotLabel(start, timeZone) {
  const time = moment.tz(start, timeZone);
  return `${time.format("dddd, MMMM D, YYYY [at] h:mm A")} (${time.format("z")})`;
}

function parseDuration(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_DURATION;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 480 || minutes % 5 !== 0) {
    throw httpError(400, "Duration must be between 15 and 480 minutes, in steps of 5.");
  }
  return minutes;
}

/** Validates staff input ("YYYY-MM-DDTHH:mm" in the lab zone) and returns sorted slots. */
function parseSlots(slots, timeZone, durationMinutes, now = new Date()) {
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > MAX_SLOTS) {
    throw httpError(400, "Offer one to three times.");
  }
  if (slots.some((slot) => typeof slot !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(slot))) {
    throw httpError(400, "Choose a date and time for every row.");
  }
  if (new Set(slots).size !== slots.length) throw httpError(400, "Each offered time must be different.");
  const parsed = slots.map((slot) => {
    const start = moment.tz(slot, SLOT_FORMAT, true, timeZone);
    if (!start.isValid() || start.format(SLOT_FORMAT) !== slot) {
      throw httpError(400, `${slot} is not a valid time in ${timeZone}.`);
    }
    // A repeated wall time can denote two different instants during fall-back.
    const offsets = new Set(moment.tz.zone(timeZone).offsets);
    const wall = moment.utc(slot, SLOT_FORMAT, true).valueOf();
    for (const offset of offsets) {
      const instant = wall + offset * 60000;
      if (instant !== start.valueOf() && moment.tz(instant, timeZone).format(SLOT_FORMAT + ":ss") === slot + ":00") {
        throw httpError(400, `${slot} occurs twice in ${timeZone}. Choose an unambiguous time.`);
      }
    }
    if (!start.isAfter(now)) throw httpError(400, "Offered times must be in the future.");
    return {
      input: slot,
      startAt: start.toDate(),
      endAt: start.clone().add(durationMinutes, "minutes").toDate(),
      label: slotLabel(start, timeZone),
    };
  });
  parsed.sort((a, b) => a.startAt - b.startAt);
  if (new Set(parsed.map((slot) => slot.label)).size !== parsed.length) {
    throw httpError(400, "Each offered time must be different.");
  }
  return parsed;
}

/**
 * full: the interval is free. partial: a busy event overlaps part of it.
 * unavailable: busy events cover all of it.
 */
function classifyAvailability(startAt, endAt, busy = []) {
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  const pieces = busy
    .map(({ start: s, end: e }) => [Math.max(start, new Date(s).getTime()), Math.min(end, new Date(e).getTime())])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let cursor = start;
  for (const [s, e] of pieces) {
    const from = Math.max(s, cursor);
    if (e > from) {
      covered += e - from;
      cursor = e;
    }
  }
  if (covered === 0) return "full";
  return covered >= end - start ? "unavailable" : "partial";
}

const ms = (value) => new Date(value).getTime();
const overlaps = (a, b) => ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);

// FreeBusy may merge several events. Remove only the parts explained by
// confirmed bookings, even when a booking ends exactly at the slot start.
function unexplainedBusy(busy, bookings) {
  const sorted = [...bookings].sort((a, b) => ms(a.start) - ms(b.start));
  const remaining = [];
  for (const interval of busy) {
    let start = interval.start;
    for (const booking of sorted) {
      if (ms(booking.start) >= ms(interval.end)) break;
      if (ms(booking.end) <= ms(start)) continue;
      if (ms(booking.start) > ms(start)) remaining.push({ start, end: booking.start });
      start = booking.end;
      if (ms(start) >= ms(interval.end)) break;
    }
    if (ms(start) < ms(interval.end)) remaining.push({ start, end: interval.end });
  }
  return remaining;
}

/**
 * Explains what overlaps one slot, so staff can decide whether to go ahead:
 * - appointment: a confirmed DRDB booking in the same room
 * - offer: a time currently offered to (or chosen by) another family; not on the calendar
 * - calendar: a busy room-calendar interval no DRDB booking accounts for
 */
function slotConflicts(slot, { bookings = [], offered = [], busy = [] } = {}) {
  const window = { start: slot.startAt, end: slot.endAt };
  const hits = [
    ...bookings.filter((item) => overlaps(item, window)).map((item) => ({ kind: "appointment", ...item })),
    ...offered.filter((item) => overlaps(item, window)).map((item) => ({ kind: "offer", ...item })),
    ...unexplainedBusy(busy, bookings).filter((item) => overlaps(item, window))
      .map(({ start, end }) => ({ kind: "calendar", start, end })),
  ];
  return hits.sort((a, b) => ms(a.start) - ms(b.start));
}

/** The family's response window: a week, but no later than the last offered time. */
function offerExpiry(slots, now = new Date()) {
  const week = moment(now).add(RESPONSE_WINDOW_DAYS, "days").valueOf();
  const last = Math.max(...slots.map((slot) => new Date(slot.startAt).getTime()));
  return new Date(Math.min(week, last));
}

function answerText(response, questionId) {
  const value = response?.answers?.[questionId]?.textAnswers?.answers?.[0]?.value;
  return typeof value === "string" ? value.trim() : "";
}

// Forms returns times as "HH:MM" (sometimes with seconds).
function formatTime(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(value || "");
  return match ? moment(`${match[1]}:${match[2]}`, "H:mm").format("h:mm A") : "";
}

/** "Tuesday, December 29, 2026, between 9:00 AM and 12:00 PM. Note: ..." */
function formatPreference({ date, from, to, notes }) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? moment(date, "YYYY-MM-DD").format("dddd, MMMM D, YYYY") : (date || "");
  const start = formatTime(from);
  const end = formatTime(to);
  const range = start && end ? `between ${start} and ${end}` : start ? `from ${start}` : end ? `until ${end}` : "";
  const when = [day, range].filter(Boolean).join(", ");
  if (!when) return notes || "";
  return [`${when[0].toUpperCase()}${when.slice(1)}.`, notes && `Note: ${notes}`].filter(Boolean).join(" ");
}

/**
 * Returns the first valid submission inside the offer window, or null.
 * The choice must match a saved label exactly, or be "None" with a preferred
 * date, time range or note. Older forms had only the note question.
 */
function pickResponse(responses, { choiceQuestionId, preferredQuestionId, dateQuestionId, fromQuestionId, toQuestionId, slots, createdAt, expiresAt }) {
  const from = new Date(createdAt).getTime();
  const until = new Date(expiresAt).getTime();
  const sorted = [...(responses || [])]
    .filter((response) => response?.responseId)
    .map((response) => ({ response, at: new Date(response.lastSubmittedTime || response.createTime).getTime() }))
    .filter(({ at }) => Number.isFinite(at) && at >= from && at < until)
    .sort((a, b) => a.at - b.at || a.response.responseId.localeCompare(b.response.responseId));
  for (const { response, at } of sorted) {
    const choice = answerText(response, choiceQuestionId);
    const familyNote = answerText(response, preferredQuestionId) || null;
    const slot = slots.find((item) => item.label === choice);
    if (slot && at < new Date(slot.startAt).getTime()) return { responseId: response.responseId, respondedAt: new Date(at), slotId: slot.id, preferredText: null, familyNote };
    if (choice !== NONE_LABEL) continue;
    const preferred = formatPreference({
      date: answerText(response, dateQuestionId), from: answerText(response, fromQuestionId),
      to: answerText(response, toQuestionId),
      // Legacy forms used the free-text question for the alternative time itself.
      notes: dateQuestionId ? null : familyNote,
    });
    // The one-page form permits a decline without an alternative. Never
    // discard that reply or invent a suggestion on the family's behalf.
    if (preferred || dateQuestionId) {
      return { responseId: response.responseId, respondedAt: new Date(at), slotId: null, preferredText: preferred.slice(0, 2000) || null, familyNote };
    }
  }
  return null;
}

/** open, auto-rejected (offer form may stay open), or closed. */
function scheduleState(schedule) {
  if (!schedule) return "closed";
  const completed = schedule.Completed === true || Number(schedule.Completed) === 1;
  if (OPEN_STATUSES.includes(schedule.Status) && !completed) return "open";
  if (schedule.Status === "Rejected" && schedule.ClosedBy === "auto-completion" &&
      REACTIVATABLE_STATUSES.includes(schedule.StatusBeforeClosure)) return "auto-rejected";
  return "closed";
}

/** Offer times appears on open TBD/Rescheduling/No Show schedules and auto-rejected TBD ones. */
function canOffer(schedule) {
  const state = scheduleState(schedule);
  return state === "open" || (state === "auto-rejected" && schedule.StatusBeforeClosure === "TBD");
}

function isActivePerson(person, labId) {
  return Boolean(person && !person.Retired && !(person.Active === false || person.Active === 0) &&
    (labId == null || Number(person.FK_Lab) === Number(labId)));
}

/** Recruiter (ScheduledBy), then the offer creator, then a lab manager or PI. */
function pickRecipient({ recruiter, creator, managers = [] }, labId) {
  if (isActivePerson(recruiter, labId)) return { person: recruiter, reason: "recruiter" };
  if (isActivePerson(creator, labId)) return { person: creator, reason: "creator" };
  const order = ["Lab manager", "PI", "Admin"];
  const manager = managers
    .filter((person) => isActivePerson(person, labId) && order.includes(person.Role))
    .sort((a, b) => order.indexOf(a.Role) - order.indexOf(b.Role) || a.id - b.id)[0];
  return manager ? { person: manager, reason: "manager" } : null;
}

module.exports = {
  NONE_LABEL,
  DEFAULT_DURATION,
  OPEN_STATUSES,
  httpError,
  slotLabel,
  parseDuration,
  parseSlots,
  classifyAvailability,
  slotConflicts,
  offerExpiry,
  pickResponse,
  formatPreference,
  scheduleState,
  canOffer,
  isActivePerson,
  pickRecipient,
};
