const { normalizeAppointmentTime, formatDateInTimezone } = require('../utils/dateTime');
const { presentVisit } = require('../utils/visitPresentation');

const textList = values => Array.isArray(values) ? values.filter(value => typeof value === 'string').map(value => value.slice(0, 200)).slice(0, 20).join(', ') : '';

// A real schedule: stage, headings and the appointment card all come from its saved state.
async function savedVisitOptions(content, lab, context) {
  const { appointments, location, timeZone } = context.presentation || {};
  const visit = presentVisit({
    emailType: content.emailType, schedule: context.schedule, appointments, lab: { Location: location }, timeZone,
  });
  const options = { lab, subject: content.subject, htmlBody: content.body };
  if (visit.warning) options.warning = visit.warning;
  if (visit.progress) options.progress = visit.progress;
  if (visit.title) options.title = visit.title;
  if (visit.preheader) options.preheader = visit.preheader;
  if (visit.category) options.category = visit.category;
  if (visit.details) options.details = visit.details;
  return options;
}

// Sample data (study settings, test sends) has no schedule, so it uses the supplied appointment.
async function sampleOptions(content, lab) {
  const options = { lab, subject: content.subject, htmlBody: content.body };
  if (!content.appointment) return options;
  const appointment = content.appointment;
  const { getEffectiveTimezone } = require('./timezoneService');
  const timeZone = await getEffectiveTimezone(lab.id);
  let time;
  try {
    if (typeof appointment.time !== 'string' || !appointment.time.trim()) throw new Error();
    time = normalizeAppointmentTime(appointment.time, timeZone);
  } catch {
    const error = new Error('A valid appointment date and time is required for the email preview.');
    error.status = 400;
    throw error;
  }
  options.details = [
    { label: 'When', value: formatDateInTimezone(time, 'dddd, MMMM D, YYYY [at] h:mm A z', timeZone) },
    { label: 'Study', value: textList(appointment.studies) || 'Your scheduled study' },
    { label: 'Where', value: appointment.online === true ? 'Online — joining details below' : lab.Location || 'See visit instructions below' },
  ];
  const children = textList(appointment.children);
  if (children) options.details.push({ label: 'Participating', value: children });
  return options;
}

// The same presentation feeds previews and sent mail.
const messageOptions = (content, lab, context) => context?.schedule ? savedVisitOptions(content, lab, context) : sampleOptions(content, lab);

module.exports = { messageOptions };
