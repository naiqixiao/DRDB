const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");

const calendarService = require("../services/googleCalendarService");
const { getRequester } = require("../services/reengagementService");
const { getEffectiveTimezone } = require("../services/timezoneService");

// a new calendar event creation function to generate a list of events for each appointment, and then send the output back to frontend.
exports.create = asyncHandler(async (req, res) => {
  try {
    const tz = await getEffectiveTimezone(req.body.lab);
    req.body.event.timeZone = tz;

    const event = await calendarService.createEvent(
      req.oAuth2Client,
      req.body.event
    );
    res.status(200).send(event);
  } catch (error) {
    console.error("Calendar create error:", error);
    if (res) res.status(500).json({ error: error.message });
  }
});

exports.update = asyncHandler(async (req, res) => {
  try {
    const tz = await getEffectiveTimezone(req.body.lab);
    req.body.event.timeZone = tz;

    const event = await calendarService.updateEvent(
      req.oAuth2Client,
      req.body.event
    );
    res.status(200).send(event);
  } catch (error) {
    console.error("Calendar update error:", error);
    if (res) res.status(500).json({ error: error.message });
  }
});

// The schedule has already been saved and any re-engagement approval consumed.
exports.loadSyncAppointment = asyncHandler(async (req, res, next) => {
  const requester = await getRequester(req.userData?.id);
  if (!requester || Number(req.body.lab) !== Number(requester.FK_Lab)) {
    return res.status(403).json({ message: "An active member of this lab is required." });
  }
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Invalid appointment ID." });
  const appointment = await model.appointment.findByPk(req.params.id, {
    include: [
      { model: model.study, attributes: ["FK_Lab", "FK_TestingRoom"], where: { FK_Lab: requester.FK_Lab } },
      { model: model.schedule, attributes: ["Status", "AppointmentTime", "BookedDurationMinutes"], required: true },
    ],
  });
  if (!appointment) return res.status(404).json({ message: "Appointment not found." });
  const existingEventId = appointment.calendarEventId;
  if (!existingEventId && appointment.Schedule.Status !== "Confirmed") return res.status(204).end();
  if (!appointment.Schedule.AppointmentTime) {
    return res.status(409).json({ message: "The saved appointment has no calendar time." });
  }
  res.locals.syncAppointment = appointment;
  res.locals.syncLabId = requester.FK_Lab;
  req.body.lab = requester.FK_Lab;
  next();
});

exports.syncAppointment = asyncHandler(async (req, res) => {
  const { syncAppointment: appointment, syncLabId: labId } = res.locals;
  const existingEventId = appointment.calendarEventId;
  const room = appointment.Study.FK_TestingRoom && await model.testingRoom.findOne({
    where: { id: appointment.Study.FK_TestingRoom, FK_Lab: labId },
  });
  const { summary, description, location, attendees } = req.body.event || {};
  const event = {
    summary, description, location, attendees,
    calendarId: room?.calendarId || "primary",
    AppointmentTime: appointment.Schedule.AppointmentTime,
    timeZone: await getEffectiveTimezone(labId),
    eventId: existingEventId,
    durationMinutes: appointment.Schedule.BookedDurationMinutes || 60,
  };
  const result = existingEventId
    ? await calendarService.updateEvent(req.oAuth2Client, event)
    : await calendarService.createEvent(req.oAuth2Client, event);
  await appointment.update({ calendarEventId: result.eventId, eventURL: result.eventURL });
  res.json({ eventId: result.eventId, eventURL: result.eventURL });
});

exports.delete = asyncHandler(async (req, res) => {
  try {
    const Schedule = await model.schedule.findOne({
      where: { id: req.query.FK_Schedule },
    });

    if (Schedule.calendarEventId) {
      await calendarService.deleteEvent(
        req.oAuth2Client,
        "primary",
        Schedule.calendarEventId
      );
      await model.schedule.update(
        { eventURL: null, calendarEventId: null },
        { where: { id: req.query.FK_Schedule } }
      );
      return res.status(200).send("Calendar event successfully deleted.");
    }

    let Appointment;
    if (!req.query.id || req.query.id === "undefined" || req.query.id === "null") {
      // Find one of the appointments belonging to this schedule
      Appointment = await model.appointment.findOne({
        where: { FK_Schedule: req.query.FK_Schedule },
      });
    } else {
      Appointment = await model.appointment.findOne({
        where: { id: req.query.id },
      });
    }

    if (!Appointment) {
      // If we completely fail to find the appointment, safely attempt primary calendar
      if (req.query.eventId) {
        try {
          await calendarService.deleteEvent(
            req.oAuth2Client,
            "primary",
            req.query.eventId
          );
        } catch(e) { /* ignore */ }
      }
      return res.status(200).send("Calendar event deleted (or ignored due to missing Appointment)");
    }

    const TestingRooms = await model.testingRoom.findAll({
      where: { FK_Lab: req.query.lab },
    });

    const Study = await model.study.findOne({
      where: { id: Appointment.FK_Study },
    });

    const testingRoomId = Study.FK_TestingRoom;
    let calId;
    if (testingRoomId) {
      const curTestingRoom = TestingRooms.find(
        (room) => room.id === testingRoomId
      );
      calId = curTestingRoom.calendarId;
    } else {
      calId = "primary";
    }

    if (Appointment.calendarEventId) {
      await calendarService.deleteEvent(
        req.oAuth2Client,
        calId,
        Appointment.calendarEventId
      );
    }

    await model.appointment.update(
      { eventURL: null, calendarEventId: null },
      { where: { id: req.query.id } }
    );

    console.log("Calendar event successfully deleted.");
    res.status(200).send("Calendar event successfully deleted.");
  } catch (error) {
    console.error("Calendar delete error:", error);
    res.status(500).json({ error: error.message });
  }
});

exports.createSecondaryCalendar = asyncHandler(async (req, res) => {
  try {
    const result = await calendarService.createSecondaryCalendar(
      req.oAuth2Client,
      req.body.calendarName
    );

    res.status(200).json({
      calendarId: result.calendarId,
      message: "A new calendar is created.",
    });
  } catch (error) {
    console.error("Error creating secondary calendar:", error);
    res.status(500).json({ error: "An error occurred" });
  }
});
