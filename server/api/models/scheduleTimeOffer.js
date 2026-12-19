const { DataTypes: T } = require("sequelize");

// Keep in step with MySQL/migrate_schedule_time_offers.sql.
// See docs/google-forms-time-slot-offers-plan.md.
module.exports = (db) => {
  const scheduleTimeOffer = db.define("ScheduleTimeOffer", {
    FK_Schedule: { type: T.INTEGER, allowNull: false },
    labId: { type: T.INTEGER, allowNull: false },
    // Set to FK_Schedule while the offer is the schedule's current offer
    // (active or responded). The unique index allows one per schedule.
    ActiveScheduleId: { type: T.INTEGER, allowNull: true, unique: true },
    // Set to FK_Schedule while the Google Form is being created, so two
    // requests for the same schedule cannot both create a form.
    ReservationKey: { type: T.INTEGER, allowNull: true, unique: true },
    // creating | active | responded | expired | replaced | withdrawn | closed | failed
    status: { type: T.STRING(16), allowNull: false, defaultValue: "creating" },
    formId: T.STRING(128),
    responderUrl: T.STRING(512),
    editUrl: T.STRING(512),
    choiceQuestionId: T.STRING(64),
    preferredQuestionId: T.STRING(64),
    // Date and time-range questions for "None of these times work".
    // Empty on forms made before they existed.
    dateQuestionId: T.STRING(64),
    fromQuestionId: T.STRING(64),
    toQuestionId: T.STRING(64),
    // Empty when the prefill entry could not be read; links are then plain.
    prefillEntry: T.STRING(64),
    links: T.JSON,
    // open | close-pending | closed | trashed
    formState: { type: T.STRING(16), allowNull: false, defaultValue: "open" },
    createdBy: { type: T.INTEGER, allowNull: false },
    recruiterId: T.INTEGER,
    durationMinutes: { type: T.INTEGER, allowNull: false, defaultValue: 60 },
    testingRoomId: T.INTEGER,
    online: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
    timeZone: { type: T.STRING(64), allowNull: false },
    expiresAt: { type: T.DATE, allowNull: false },
    requestId: T.STRING(64),
    responseId: T.STRING(128),
    selectedSlotId: T.INTEGER,
    preferredText: T.TEXT,
    familyNote: T.TEXT("medium"),
    respondedAt: T.DATE,
    // Whether recording the response reopened an auto-rejected schedule.
    reactivated: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
    reactivationBlocked: T.STRING(255),
    notifyRecipientId: T.INTEGER,
    // none | unassigned | pending | sending | sent | failed | review
    emailState: { type: T.STRING(16), allowNull: false, defaultValue: "none" },
    emailAttempts: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
    // Tentative events on the room calendar, one per offered time:
    // none | placing | held | release (to remove) | released | ask (schedule confirmed;
    // staff decide) | kept (staff chose to keep them)
    holdState: { type: T.STRING(16), allowNull: true, defaultValue: "none" },
    holdCalendarId: T.STRING(255),
    holdError: T.STRING(255),
    badgeSeenAt: T.DATE,
    closedAt: T.DATE,
  }, {
    indexes: [
      { unique: true, name: "offer_lab_request", fields: ["labId", "requestId"] },
      { unique: true, name: "offer_form_response", fields: ["formId", "responseId"] },
      { fields: ["FK_Schedule"] },
      { fields: ["labId", "formState"] },
      { fields: ["notifyRecipientId", "status"] },
    ],
  });

  const scheduleTimeOfferSlot = db.define("ScheduleTimeOfferSlot", {
    offerId: { type: T.INTEGER, allowNull: false },
    startAt: { type: T.DATE, allowNull: false },
    endAt: { type: T.DATE, allowNull: false },
    timeZone: { type: T.STRING(64), allowNull: false },
    // The exact choice text in the form; responses return this text.
    label: { type: T.STRING(255), allowNull: false },
    // The tentative hold on the room calendar, until it is removed.
    calendarEventId: T.STRING(255),
  }, { indexes: [{ fields: ["offerId"] }] });

  scheduleTimeOffer.hasMany(scheduleTimeOfferSlot, { foreignKey: "offerId", as: "Slots", onDelete: "CASCADE" });
  scheduleTimeOfferSlot.belongsTo(scheduleTimeOffer, { foreignKey: "offerId" });

  // One row per chosen slot checked at booking: how often a family's chosen
  // room time was taken while they decided. Evidence for version 2 holds.
  const scheduleTimeOfferBookingCheck = db.define("ScheduleTimeOfferBookingCheck", {
    labId: { type: T.INTEGER, allowNull: false },
    offerId: { type: T.INTEGER, allowNull: false },
    slotId: { type: T.INTEGER, allowNull: false },
    testingRoomId: T.INTEGER,
    slotStartAt: { type: T.DATE, allowNull: false },
    firstKnownState: T.STRING(16),
    everTaken: T.BOOLEAN,
    // full (room free) | partial | unavailable | unknown; the latest check wins.
    state: { type: T.STRING(16), allowNull: false },
  }, {
    indexes: [
      { unique: true, name: "offer_booking_check_slot", fields: ["offerId", "slotId"] },
      { fields: ["labId", "updatedAt"] },
    ],
  });

  return { scheduleTimeOffer, scheduleTimeOfferSlot, scheduleTimeOfferBookingCheck };
};
