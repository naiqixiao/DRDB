// Schedule.BookingGeneration advances on a real booking transition, so each
// booking gets its own appointment conversation and each rescheduling attempt
// its own conversation. It is not derived from updatedAt, send counts or dates.
//
// A transition is:
//   - a Status change into or out of "Confirmed" (booking, reopening, rescheduling,
//     cancelling), including re-confirming at the same time; or
//   - a different AppointmentTime while the schedule is Confirmed.
// Saving the same values again, reminders and other bookkeeping do not advance it.

const CONFIRMED = "Confirmed";

const instant = (value) => {
  if (value === null || value === undefined) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? String(value) : time;
};

function isBookingTransition(previous, next) {
  const status = next.Status === undefined ? previous.Status : next.Status;
  if (next.Status !== undefined && next.Status !== previous.Status &&
      (previous.Status === CONFIRMED || next.Status === CONFIRMED)) return true;
  return status === CONFIRMED && next.AppointmentTime !== undefined &&
    instant(previous.AppointmentTime) !== instant(next.AppointmentTime);
}

// The same rule as a SQL expression for bulk updates, where old values are only
// known to the database. MySQL and MariaDB evaluate SET assignments left to
// right, so BookingGeneration must come before Status and AppointmentTime in the SET list.
function bookingGenerationExpression(attributes, escape) {
  const conditions = [];
  if (attributes.Status !== undefined) {
    const status = escape(attributes.Status);
    conditions.push(`(\`Status\` <> ${status} AND (\`Status\` = '${CONFIRMED}' OR ${status} = '${CONFIRMED}'))`);
  }
  if (attributes.AppointmentTime !== undefined) {
    const parsed = attributes.AppointmentTime === null ? null : new Date(attributes.AppointmentTime);
    if (parsed === null || !Number.isNaN(parsed.getTime())) {
      const status = attributes.Status !== undefined ? escape(attributes.Status) : "`Status`";
      conditions.push(`(${status} = '${CONFIRMED}' AND NOT (\`AppointmentTime\` <=> ${escape(parsed)}))`);
    }
  }
  if (!conditions.length) return null;
  return `IF(${conditions.join(" OR ")}, \`BookingGeneration\` + 1, \`BookingGeneration\`)`;
}

// Hooks that apply the rule to every write path (instance save, bulk update, create).
function bookingGenerationHooks(sequelize) {
  return {
    beforeCreate(instance) {
      // Server-managed: ignore any value in the request body.
      instance.setDataValue("BookingGeneration", instance.Status === CONFIRMED ? 1 : 0);
    },
    beforeUpdate(instance, options = {}) {
      if (options.individualHooks) return;
      instance.setDataValue("BookingGeneration", instance._previousDataValues.BookingGeneration ?? 0);
      const next = {};
      if (instance.changed("Status")) next.Status = instance.Status;
      if (instance.changed("AppointmentTime")) next.AppointmentTime = instance.AppointmentTime;
      if (isBookingTransition(instance._previousDataValues, next)) {
        instance.setDataValue("BookingGeneration", (instance._previousDataValues.BookingGeneration ?? 0) + 1);
      }
      if (options.fields && !options.fields.includes("BookingGeneration")) options.fields.push("BookingGeneration");
    },
    beforeBulkUpdate(options) {
      const { BookingGeneration, ...attributes } = options.attributes || {};
      const expression = bookingGenerationExpression(attributes, (value) => sequelize.escape(value));
      options.attributes = expression
        ? { BookingGeneration: sequelize.literal(expression), ...attributes }
        : attributes;
      // Sequelize maps values in fields order before generating the SET list.
      if (expression && Array.isArray(options.fields)) {
        options.fields = ["BookingGeneration", ...options.fields.filter(field => field !== "BookingGeneration")];
      }
    },
  };
}

module.exports = { isBookingTransition, bookingGenerationExpression, bookingGenerationHooks };
