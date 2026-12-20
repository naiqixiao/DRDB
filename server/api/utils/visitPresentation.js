/**
 * One presentation model for every email about a study visit. Preview, manual delivery and
 * automated reminders all describe the visit through this module, so a family sees the same
 * stage, headings and appointment card whichever path produced the message.
 *
 * Everything here is derived from the saved schedule, never from browser-supplied state.
 */
const moment = require("moment-timezone");
const { formatDateInTimezone } = require("./dateTime");

const STAGES = [
  { id: "scheduling", label: "Scheduling" },
  { id: "confirmed", label: "Confirmed" },
  { id: "completed", label: "Completed" },
];
// Visits that were cancelled or declined have no path forward to show.
const HIDDEN_STATUSES = ["Cancelled", "Rejected"];

const isCompleted = (schedule) => schedule?.Status === "Completed" || schedule?.Completed === true || Number(schedule?.Completed) === 1;

/** The saved state decides the stage. A reminder, update or thank-you never moves it. */
function stageOf(schedule) {
  if (!schedule || HIDDEN_STATUSES.includes(schedule.Status)) return null;
  if (isCompleted(schedule)) return "completed";
  if (schedule.Status === "Confirmed") return "confirmed";
  // TBD, Rescheduling, Rescheduled and No Show all need a (new) time.
  return "scheduling";
}

function progressOf(stage) {
  if (!stage) return null;
  const current = STAGES.findIndex(({ id }) => id === stage);
  return STAGES.map(({ id, label }, index) => ({
    id, label, state: index < current ? "done" : index === current ? "current" : "upcoming",
  }));
}

const firstName = (name) => String(name || "").trim().split(/\s+/)[0];
const unique = (values) => [...new Set(values.filter(Boolean))];

/** "tomorrow at 10 AM", "today at 2:30 PM" or "on Mon, Mar 11 at 10 AM" in the lab's timezone. */
function whenPhrase(time, timeZone, now = new Date()) {
  const visit = moment.tz(time, timeZone);
  const days = visit.clone().startOf("day").diff(moment.tz(now, timeZone).startOf("day"), "days");
  const clock = visit.minutes() === 0 ? visit.format("h A") : visit.format("h:mm A");
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : `on ${visit.format("ddd, MMM D")}`;
  return `${day} at ${clock}`;
}

/** The headings staff and families read, specific to what this email asks of them. */
function headingFor(emailType, { confirmed, time, timeZone, now }) {
  if (!confirmed && ["Confirmation", "Reminder"].includes(emailType)) {
    return { title: "An update about your visit", preheader: "Please contact the lab about scheduling.", category: "Visit update" };
  }
  const when = emailType === "Reminder" && confirmed && time ? whenPhrase(time, timeZone, now) : "";
  const fullWhen = confirmed && time && timeZone ? formatDateInTimezone(time, "dddd, MMMM D [at] h:mm A z", timeZone) : "";
  switch (emailType) {
    case "Introduction":
      return { title: "You’re invited to take part in a study", preheader: "Learn about the study and choose a time that suits your family.", category: "Study invitation" };
    case "Follow-up":
      return { title: "Following up on our invitation", preheader: "We’d still love to find a time that works for your family.", category: "Study invitation" };
    case "TimeOffer":
      return { title: "Choose a time for your visit", preheader: "Pick one of the offered times, or tell us what works better.", category: "Scheduling your visit" };
    case "Confirmation":
      return { title: "Your visit is confirmed", preheader: fullWhen ? `${fullWhen}. Everything you need is inside.` : "Everything you need for your visit is inside.", category: "Visit confirmation" };
    case "ScheduleUpdate":
      return { title: confirmed ? "Your visit details have changed" : "An update about your visit",
        preheader: fullWhen ? `New details: ${fullWhen}.` : "Please read what has changed.", category: "Visit update" };
    case "Reminder":
      return { title: when ? `Reminder — your visit is ${when}` : "Reminder — your visit is coming up",
        preheader: fullWhen ? `${fullWhen}. A quick reminder with everything you need.` : "A quick reminder about your upcoming visit.", category: "Study reminder" };
    case "Reschedule":
      return { title: "Let’s find a new time for your visit", preheader: "Your earlier time no longer works. Choose a new one.", category: "Scheduling your visit" };
    case "noShowReminder":
      return { title: "We missed you — let’s find a new time", preheader: "We’d be glad to arrange another visit.", category: "Scheduling your visit" };
    case "cancelledReminder":
      return { title: "Your visit has been cancelled", preheader: "Tell us if you’d like to find another time.", category: "Scheduling your visit" };
    case "ThankYou":
      return { title: "Thank you for visiting our lab", preheader: "Thank you for taking part in our research.", category: "Thank you" };
    default:
      return {};
  }
}

// Use only configured HTTPS joining URLs. A download link or template marker is not a meeting.
function joiningUrl(appointment, lab) {
  const raw = appointment.PrimaryExperimenter?.[0]?.ZoomLink || lab?.ZoomLink;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function appointmentDetail(appointment, lab) {
  const { Study, Child } = appointment;
  return {
    studyName: Study.StudyName, studyType: Study.StudyType, childName: Child?.Name,
    joinUrl: Study.StudyType === "Online" ? joiningUrl(appointment, lab) : null,
  };
}

function visitSnapshot(appointments, lab, timeZone) {
  return {
    location: lab.Location, timeZone, transportation: lab.TransportationInstructions,
    appointments: appointments.map(a => appointmentDetail(a, lab)),
  };
}

function visitFormat(appointments) {
  const online = appointments.filter(a => a.studyType === "Online");
  const onsite = appointments.filter(a => a.studyType !== "Online");
  return { online, onsite, mixed: Boolean(online.length && onsite.length) };
}

/**
 * @param {object} input
 * @param {string} input.emailType
 * @param {object} input.schedule      saved schedule: Status, Completed, AppointmentTime
 * @param {Array}  input.appointments  [{ studyName, studyType, childName }] for the selected appointments
 * @param {object} input.lab
 * @param {string} input.timeZone      the lab's effective timezone
 */
function presentVisit({ emailType, schedule, appointments = [], lab, timeZone, now }) {
  const stage = stageOf(schedule);
  // The card is a promise about a specific time, so only a confirmed visit gets one.
  const confirmed = stage === "confirmed" && Boolean(schedule?.AppointmentTime);
  const heading = headingFor(emailType, { confirmed, time: schedule?.AppointmentTime, timeZone, now });
  const showCard = confirmed && ["Confirmation", "ScheduleUpdate", "Reminder"].includes(emailType);

  let details, warning;
  if (showCard) {
    const studies = unique(appointments.map(({ studyName }) => studyName));
    const children = unique(appointments.map(({ childName }) => firstName(childName)));
    const { online, onsite, mixed } = visitFormat(appointments);
    const missing = online.filter(a => !a.joinUrl);
    if (missing.length) {
      warning = "No saved joining link for " + unique(missing.map(a => a.studyName || "the online study")).join(", ")
        + ". Check that the draft explains how to join.";
    }
    const room = lab?.Location || "In person";
    const onlineLabel = missing.length ? "Online" : "Online — joining details below";
    const names = list => unique(list.map(a => a.studyName || "Study")).join(", ");
    const where = mixed ? names(onsite) + " — " + room + " / " + names(online) + " — " + onlineLabel
      : online.length ? onlineLabel : room;
    details = [
      { label: "When", value: formatDateInTimezone(schedule.AppointmentTime, "dddd, MMMM D, YYYY [at] h:mm A z", timeZone) },
      { label: "Study", value: studies.join(", ") || "Your scheduled study" },
      { label: "Where", value: where },
    ];
    const links = new Set();
    for (const { studyName, joinUrl } of online) {
      if (!joinUrl || links.has(joinUrl)) continue;
      links.add(joinUrl);
      const linked = online.filter(a => a.joinUrl === joinUrl);
      details.push({ label: "Join online", value: studyName ? names(linked) : "Join the study", href: joinUrl });
    }
    if (children.length) details.push({ label: "Participating", value: children.join(", ") });
  }

  return { stage, progress: progressOf(stage), showCard, details, warning, ...heading };
}

module.exports = { visitSnapshot, appointmentDetail, visitFormat, STAGES, stageOf, progressOf, whenPhrase, headingFor, presentVisit };
