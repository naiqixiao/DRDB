const { familyScope } = require("../utils/trainingScope");
const model = require("../models/DRDB");
const { Op } = require("sequelize");
const { QueryTypes } = require("sequelize");
const asyncHandler = require("express-async-handler");
const { google } = require("googleapis");

const config = require("../../config/general");

google.options({
  params: {
    sendUpdates: 'all'
  }
});

const fs = require("fs");
const path = require("path");
const log = require("../controllers/log");
const reengagement = require("../services/reengagementService");

const getSequelizeInstance = () => model.sequelize || config.sequelize || null;

// Helper to determine where to save JSON outputs
// Defaults to a 'stats' folder in the root of the server directory
const getStatsDir = () => {
  const dir = process.env.STATS_OUTPUT_PATH || path.join(__dirname, '../../../stats');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
};
// {
//             "FK_Schedule": 35,
//             "FK_Study": 3,
//             "FK_Family": 208,
//             "FK_Child": 415
//         }

// add an appointment (child, family, & study) to an existing schedule.
exports.create = asyncHandler(async (req, res) => {
  const newAppointmentInfo = req.body.appointment;

  try {
    // A child's earlier appointment for the same study needs a re-engagement exception.
    if (!Array.isArray(newAppointmentInfo) || !newAppointmentInfo.length ||
        newAppointmentInfo.some((app) => Number(app.FK_Schedule) !== Number(newAppointmentInfo[0].FK_Schedule))) {
      return res.status(400).json({ message: "Supply at least one appointment for a single schedule." });
    }

    const appointments = await reengagement.appointmentTransaction(async (transaction) => {
      const schedule = await model.schedule.findByPk(newAppointmentInfo[0].FK_Schedule, {
        attributes: ["id", "FK_Family"], lock: true, transaction,
      });
      if (!schedule) throw Object.assign(new Error("Schedule not found."), { status: 404 });
      for (const appointment of newAppointmentInfo) appointment.FK_Family = schedule.FK_Family;
      const claims = await reengagement.claimExceptionsForNewAppointments(newAppointmentInfo, {
        transaction, requesterId: req.userData?.id,
      });
      const created = await model.appointment.bulkCreate(newAppointmentInfo, { transaction });
      await reengagement.markExceptionsUsed(claims, created, { transaction });

      const assignments = [];
      const secondaryAssignments = [];
      created.forEach(({ id }, index) => {
        for (const FK_Experimenter of newAppointmentInfo[index].Experimenters || []) {
          assignments.push({ FK_Experimenter, FK_Appointment: id });
        }
        for (const FK_Experimenter of newAppointmentInfo[index].Experimenters_2nd || []) {
          secondaryAssignments.push({ FK_Experimenter, FK_Appointment: id });
        }
      });
      if (assignments.length) await model.experimenterAssignment.bulkCreate(assignments, { transaction });
      if (secondaryAssignments.length) await model.experimenterAssignment_2nd.bulkCreate(secondaryAssignments, { transaction });
      return created;
    });

    // update calendar event
    var Schedule = await model.schedule.findOne({
      where: { id: appointments[0].FK_Schedule },
      include: [
        {
          model: model.appointment,
          include: [
            { model: model.family },
            {
              model: model.child,
            },
            {
              model: model.study,
            },
            {
              model: model.personnel,
              as: "PrimaryExperimenter",
              through: { model: model.experimenterAssignment },
            },
            {
              model: model.personnel,
              as: "SecondaryExperimenter",
              through: { model: model.experimenterAssignment_2nd },
            },
          ],
        },
      ],
    });

    var studyNames = Schedule.Appointments.map((appointment) => {
      return (
        appointment.Study.StudyName +
        " (" +
        appointment.FK_Family +
        appointment.Child.IdWithinFamily +
        ")"
      );
    });

    studyNames = Array.from(new Set(studyNames));

    var attendees = [];

    Schedule.Appointments.forEach((appointment) => {
      appointment.PrimaryExperimenter.forEach((experimenter) => {
        attendees.push({
          displayName: experimenter.Name,
          email: experimenter.Calendar, // + ".CAL",
        });
      });
      appointment.SecondaryExperimenter.forEach((experimenter) => {
        attendees.push({
          displayName: experimenter.Name,
          email: experimenter.Calendar, // + ".CAL",
        });
      });
    });

    const updatedScheduleInfo = {
      summary: studyNames.join(" + "),
      attendees: attendees,
    };

    try {
      const updatedCal = [];

      const calendar = google.calendar({
        version: "v3",
        auth: req.oAuth2Client,
      });

      for (const appointment of Schedule.Appointments) {
        if (!appointment.calendarEventId || updatedCal.includes(appointment.FK_Study)) continue;
        updatedCal.push(appointment.FK_Study);

        const testingRooms = await model.testingRoom.findAll({
          where: { FK_Lab: req.query.lab },
        });

        const testingRoomId = appointment.Study.FK_TestingRoom;
        let calId;
        if (testingRoomId) {
          const curTestingRoom = testingRooms.find(
            (room) => room.id === testingRoomId
          );
          calId = curTestingRoom.calendarId;
        } else {
          calId = "primary";
        }

        await calendar.events.patch({
          calendarId: calId,
          eventId: appointment.calendarEventId,
          resource: updatedScheduleInfo,
          sendUpdates: "all",
          sendNotifications: true,
        });
      }
    } catch (error) {
      console.error("Calendar update error:", error);
    }

    // Update Schedule updatedAt
    Schedule.dataValues.updatedAt = new Date();

    await model.schedule.update(
      { Note: Schedule.Note + "" },
      {
        where: { id: Schedule.id },
      }
    );

    // Log
    const User = req.body.User;

    await log.createLog(
      "Appointment Added",
      User,
      "added a study appointment to a schedule(" + Schedule.id + ")"
    );

    res.status(200).send(Schedule);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: { message: error.message } });
    res.status(500).send(error);
  }
});

// Retrieve appointments from the database.
exports.search = asyncHandler(async (req, res) => {
  var queryString = {};

  if (req.query.id) {
    queryString.id = req.query.id;
  }
  if (req.query.StudyId) {
    queryString.FK_Study = req.query.StudyId;
  }
  if (req.query.FamilyId) {
    queryString.FK_Family = req.query.FamilyId;
  }
  if (req.query.ChildId) {
    queryString.FK_Child = { [Op.in]: req.query.ChildId };
  }

  if (req.query.Email) {
    queryString["$Family.Email$"] = { [Op.like]: `${req.query.Email}%` };
  }
  if (req.query.NamePrimary) {
    queryString["$Family.NamePrimary$"] = {
      [Op.like]: `${req.query.NamePrimary}%`,
    };
  }
  if (req.query.NameSecondary) {
    queryString["$Family.NameSecondary$"] = {
      [Op.like]: `${req.query.NameSecondary}%`,
    };
  }
  if (req.query.Phone) {
    queryString["$Family.Phone$"] = { [Op.like]: `${req.query.Phone}%` };
  }
  if (req.query.ChildName) {
    queryString["$Child.Name$"] = { [Op.like]: `${req.query.ChildName}%` };
  }
  if (req.query.StudyName) {
    queryString["$Study.StudyName$"] = { [Op.like]: `${req.query.StudyName}%` };
  }

  const appointment = await model.appointment.findAll({
    where: queryString,
    include: [
      { model: model.family, required: true, where: familyScope(req), attributes: ["id", "Email", "NamePrimary"] },
      {
        model: model.child,
        attributes: ["Name", "DoB", "Sex", "IdWithinFamily"],
      },
      {
        model: model.study,
        attributes: [
          "StudyName",
          "StudyType",
          "FK_Lab",
          "EmailTemplate", "IntroductionEmailSubject",
          "ReminderTemplate",
          "FollowUPEmailSnippet",
        ],
        include: [{ model: model.studyAgeGroup, as: 'AgeGroups' }],
      },
      {
        model: model.personnel,
        as: "PrimaryExperimenter",
        through: { model: model.experimenterAssignment },
        attributes: ["id", "Name", "Email", "Calendar", "ZoomLink", "Initial"],
      },
      {
        model: model.personnel,
        as: "SecondaryExperimenter",
        through: { model: model.experimenterAssignment_2nd },
        attributes: ["id", "Name", "Email", "Calendar", "ZoomLink", "Initial"],
      },
    ],
  });
  res.status(200).send(appointment);
  console.log("Search successful!");
});


exports.update = asyncHandler(async (req, res) => {
  const updatedAppointmentInfo = req.body.updatedExperimenters;
  const updatedAppointmentInfo_2nd = req.body.updatedExperimenters_2nd;

  try {
    await model.experimenterAssignment.destroy({
      where: { FK_Appointment: updatedAppointmentInfo.FK_Appointment },
    });

    await model.experimenterAssignment.create(updatedAppointmentInfo);

    await model.experimenterAssignment_2nd.destroy({
      where: { FK_Appointment: updatedAppointmentInfo_2nd[0].FK_Appointment },
    });

    if (updatedAppointmentInfo_2nd.length > 0) {
      await model.experimenterAssignment_2nd.bulkCreate(
        updatedAppointmentInfo_2nd
      );
    }

    // update calendar event
    var Schedule = await model.schedule.findOne({
      where: { id: req.body.scheduleId },
      include: [
        {
          model: model.appointment,
          include: [
            { model: model.family },
            {
              model: model.child,
            },
            {
              model: model.study,
            },
            {
              model: model.personnel,
              as: "PrimaryExperimenter",
              through: { model: model.experimenterAssignment },
            },
            {
              model: model.personnel,
              as: "SecondaryExperimenter",
              through: { model: model.experimenterAssignment_2nd },
            },
          ],
        },
      ],
    });

    var studyNames = Schedule.Appointments.map((appointment) => {
      return (
        appointment.Study.StudyName +
        " (" +
        appointment.FK_Family +
        appointment.Child.IdWithinFamily +
        ")"
      );
    });

    studyNames = Array.from(new Set(studyNames));

    var attendees = [];
    var description = "<b>Note: </b>" + Schedule.Note + "<br>";

    Schedule.Appointments.forEach((appointment) => {
      appointment.PrimaryExperimenter.forEach((experimenter) => {
        attendees.push({
          displayName: experimenter.Name,
          email: experimenter.Calendar,
        });
      });

      appointment.SecondaryExperimenter.forEach((experimenter) => {
        attendees.push({
          displayName: experimenter.Name,
          email: experimenter.Calendar,
        });
      });

      appointment.E1 =
        appointment.PrimaryExperimenter[0].Name +
        " (" +
        appointment.PrimaryExperimenter[0].Email +
        ")";

      const experimenterNames_2nd = appointment.SecondaryExperimenter.map(
        (experimenter) => {
          return experimenter.Name + " (" + experimenter.Email + ")";
        }
      );

      (appointment.E2 = experimenterNames_2nd.join(", ")),
        (description =
          description +
          "<br>==================" +
          "<br><b>" +
          appointment.Study.StudyName +
          "</b><br>" +
          "<b>E1: </b>" +
          appointment.E1 +
          "<br>" +
          "<b>E2: </b>" +
          appointment.E2 +
          "<br>");

      if (appointment.Study.StudyType == "Online")
        description =
          description +
          "<b>zoom link: </b>" +
          appointment.PrimaryExperimenter[0].ZoomLink;
    });

    const updatedScheduleInfo = {
      summary: studyNames.join(" + "),
      description: description,
      attendees: attendees,
    };

    try {
      const calendar = google.calendar({
        version: "v3",
        auth: req.oAuth2Client,
      });

      await calendar.events.patch({
        calendarId: "primary",
        eventId: Schedule.calendarEventId,
        resource: updatedScheduleInfo,
        sendUpdates: "all",
        sendNotifications: true,
      });
    } catch (err) {
      throw err;
    }

    Schedule.dataValues.updatedAt = new Date();

    // Log
    const User = req.body.User;

    await log.createLog(
      "Appointment Updated",
      User,
      "updated experimenters in study appointment"
    );

    res.status(200).send(Schedule);

    console.log("Appointment Information Updated.");
  } catch (error) {
    console.error("Appointment update error:", error);
    if (res) res.status(500).json({ error: error.message });
  }
});

exports.updateExperimenters = asyncHandler(async (req, res) => {
  const updatedAppointmentInfo = req.body.updatedExperimenters;
  const updatedAppointmentInfo_2nd = req.body.updatedExperimenters_2nd;
  const calendarId = req.body.calendarId;
  const appointmentId = req.body.appointmentId;

  const experimenterId = {
    FK_Appointment: appointmentId,
    FK_Experimenter: updatedAppointmentInfo.id,
  };

  const experimenterIds_2nd = updatedAppointmentInfo_2nd.map((experimenter) => {
    return {
      FK_Appointment: appointmentId,
      FK_Experimenter: experimenter.id,
    };
  });

  try {
    await model.experimenterAssignment.destroy({
      where: { FK_Appointment: appointmentId },
    });

    await model.experimenterAssignment.create(experimenterId);

    await model.experimenterAssignment_2nd.destroy({
      where: { FK_Appointment: appointmentId },
    });

    if (experimenterIds_2nd.length > 0) {
      await model.experimenterAssignment_2nd.bulkCreate(experimenterIds_2nd);
    }

    if (calendarId) {
      // update calendar event
      const schedule = await model.schedule.findOne({
        where: { id: req.body.scheduleId },
        include: [
          {
            model: model.appointment,
            include: [
              { model: model.family },
              {
                model: model.child,
              },
              {
                model: model.study,
              },
              {
                model: model.personnel,
                as: "PrimaryExperimenter",
                through: { model: model.experimenterAssignment },
              },
              {
                model: model.personnel,
                as: "SecondaryExperimenter",
                through: { model: model.experimenterAssignment_2nd },
              },
            ],
          },
        ],
      });

      var attendees = [];
      var description = "<b>Note: </b>" + schedule.Note + "<br>";

      schedule.Appointments.forEach((appointment) => {
        appointment.PrimaryExperimenter.forEach((experimenter) => {
          attendees.push({
            displayName: experimenter.Name,
            email: experimenter.Calendar,
          });
        });

        appointment.SecondaryExperimenter.forEach((experimenter) => {
          attendees.push({
            displayName: experimenter.Name,
            email: experimenter.Calendar,
          });
        });

        appointment.E1 =
          appointment.PrimaryExperimenter[0].Name +
          " (" +
          appointment.PrimaryExperimenter[0].Email +
          ")";

        const experimenterNames_2nd = appointment.SecondaryExperimenter.map(
          (experimenter) => {
            return experimenter.Name + " (" + experimenter.Email + ")";
          }
        );

        (appointment.E2 = experimenterNames_2nd.join(", ")),
          (description =
            description +
            "<br>==================" +
            "<br><b>" +
            appointment.Study.StudyName +
            "</b><br>" +
            "<b>E1: </b>" +
            appointment.E1 +
            "<br>" +
            "<b>E2: </b>" +
            appointment.E2 +
            "<br>");

        if (appointment.Study.StudyType == "Online") {
          description =
            description +
            "<b>zoom link: </b>" +
            appointment.PrimaryExperimenter[0].ZoomLink;
        }
      });

      const updatedScheduleInfo = {
        description: description,
        attendees: attendees,
      };

      const calendar = google.calendar({
        version: "v3",
        auth: req.oAuth2Client,
      });

      await calendar.events.patch({
        calendarId: "primary",
        eventId: calendarId,
        resource: updatedScheduleInfo,
      });
    }

    // Log
    const User = req.body.User;

    await log.createLog(
      "Appointment Updated",
      User,
      "updated experimenters in study appointment"
    );

    res.status(200).send("Experimenters updated!");

    console.log("Experimenters updated!");
  } catch (error) {
    console.error("Experimenters update error:", error);
    if (res) res.status(500).json({ error: error.message });
  }
});

// delete an appointment by the id in the request
exports.delete = asyncHandler(async (req, res) => {
  try {
    const appointment = await reengagement.appointmentTransaction(async (transaction) => {
      const row = await model.appointment.findByPk(req.query.id, {
        attributes: ["id", "FK_Schedule", "FK_Child", "FK_Study"],
        transaction, lock: true,
      });
      if (!row) return null;

      if (row.FK_Schedule) {
        // Serialize deletions on the same schedule before counting its appointments.
        await model.schedule.findByPk(row.FK_Schedule, { attributes: ["id"], transaction, lock: true });
        const remaining = await model.appointment.count({ where: { FK_Schedule: row.FK_Schedule }, transaction });
        if (remaining === 1) {
          await model.schedule.update(
            { SnapshotStudyId: row.FK_Study, SnapshotChildId: row.FK_Child },
            { where: { id: row.FK_Schedule, SnapshotStudyId: null }, transaction }
          );
        }
      }

      const assignments = { where: { FK_Appointment: row.id }, transaction };
      await model.experimenterAssignment.destroy(assignments);
      await model.experimenterAssignment_2nd.destroy(assignments);
      await model.appointment.destroy({ where: { id: row.id }, transaction });
      return row;
    });

    if (appointment) {
      await log.createLog(
        "Appointment Delete",
        req.body?.User ?? req.userData,
        `Deleted appointment ${appointment.id} from schedule (${appointment.FK_Schedule})`
      );
    }

    res.status(200).send("appointment deleted");
  } catch (error) {
    res.status(500).send(error);
  }
});

// Update monthYearN
exports.monthYearN = asyncHandler(async (req, res) => {
  const queryString = `
    SELECT 
      YEAR(Schedule.AppointmentTime) AS Year, 
      DATE_FORMAT(Schedule.AppointmentTime, '%b') AS Month, 
      DATE_FORMAT(Schedule.AppointmentTime, '%b 1 %Y') AS YearMonth, 
      Study.StudyType AS StudyType, 
      COUNT(DISTINCT Appointment.id) AS NumberOfParticipants 
    FROM Appointment 
    INNER JOIN Schedule ON Appointment.FK_Schedule = Schedule.id 
    INNER JOIN Study ON Appointment.FK_Study = Study.id 
    INNER JOIN Lab ON Study.FK_Lab = Lab.id 
    INNER JOIN Family ON Schedule.FK_Family = Family.id 
    WHERE Schedule.createdAt > '2021-01-01' 
      AND Schedule.Status = 'Confirmed' 
      AND Lab.id = 2 
      AND YEAR(Schedule.AppointmentTime) > 2020 
      AND Family.TrainingSet = 0 
    GROUP BY YearMonth, Year, Month, StudyType 
    ORDER BY Year, Month;
  `;

  try {
    const sequelizeInstance = getSequelizeInstance();
    if (!sequelizeInstance) {
      throw new Error("Sequelize instance is unavailable.");
    }

    const monthYearN = await sequelizeInstance.query(queryString, {
      type: QueryTypes.SELECT,
    });
    const jsonString = JSON.stringify(monthYearN, null, 2);

    const filePath = path.join(getStatsDir(), 'monthYearN.json');
    fs.writeFileSync(filePath, jsonString);
    
    console.log('monthYearN.json has been written successfully.');
    if (res) res.status(200).send("File has been written successfully.");
  } catch (err) {
    console.error("Monthly stats write error:", err);
    if (!res) throw err; // let the cron runner record the failure
    res.status(500).json({ error: err.message });
  }
});

// Update monthYearN0
exports.monthYearN0 = asyncHandler(async (req, res) => {
  const queryString = `
    SELECT 
      YEAR(Schedule.AppointmentTime) AS Year, 
      DATE_FORMAT(Schedule.AppointmentTime, '%b') AS Month, 
      DATE_FORMAT(Schedule.AppointmentTime, '%b 1 %Y') AS YearMonth, 
      Study.StudyType AS StudyType, 
      COUNT(DISTINCT Appointment.id) AS NumberOfParticipants 
    FROM Appointment 
    INNER JOIN Schedule ON Appointment.FK_Schedule = Schedule.id 
    INNER JOIN Study ON Appointment.FK_Study = Study.id 
    INNER JOIN Lab ON Study.FK_Lab = Lab.id 
    INNER JOIN Family ON Schedule.FK_Family = Family.id 
    WHERE Schedule.createdAt > '2021-01-01' 
      AND Schedule.Status = 'Confirmed' 
      AND YEAR(Schedule.AppointmentTime) > 2020 
      AND Family.TrainingSet = 0 
    GROUP BY YearMonth, Year, Month, StudyType 
    ORDER BY Year, Month;
  `;

  try {
    const sequelizeInstance = getSequelizeInstance();
    if (!sequelizeInstance) {
      throw new Error("Sequelize instance is unavailable.");
    }

    const monthYearN = await sequelizeInstance.query(queryString, {
      type: QueryTypes.SELECT,
    });
    res.status(200).send(monthYearN);
  } catch (err) {
    console.error("Monthly stats query error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Update monthYearWeekN
exports.monthYearWeekN = asyncHandler(async (req, res) => {
  const queryString = `
    SELECT 
      YEAR(Schedule.AppointmentTime) AS Year, 
      DATE_FORMAT(Schedule.AppointmentTime, '%b') AS Month, 
      DATE_FORMAT(Schedule.AppointmentTime, '%a') AS weekday, 
      COUNT(Appointment.id) AS NumberOfParticipants 
    FROM Appointment 
    INNER JOIN Schedule ON Appointment.FK_Schedule = Schedule.id 
    INNER JOIN Study ON Appointment.FK_Study = Study.id 
    INNER JOIN Lab ON Study.FK_Lab = Lab.id 
    INNER JOIN Family ON Schedule.FK_Family = Family.id 
    WHERE Schedule.createdAt > '2021-01-01' 
      AND Schedule.Status = 'Confirmed' 
      AND Lab.id = 2 
      AND YEAR(Schedule.AppointmentTime) > 2020 
      AND Family.TrainingSet = 0  
    GROUP BY weekday, Year, Month 
    ORDER BY Year, Month, weekday;
  `;

  try {
    const sequelizeInstance = getSequelizeInstance();
    if (!sequelizeInstance) {
      throw new Error("Sequelize instance is unavailable.");
    }

    const monthYearWeekN = await sequelizeInstance.query(queryString, {
      type: QueryTypes.SELECT,
    });
    const jsonString = JSON.stringify(monthYearWeekN, null, 2);

    const filePath = path.join(getStatsDir(), 'monthYearWeekN.json');
    fs.writeFileSync(filePath, jsonString);
    
    console.log('monthYearWeekN.json has been written successfully.');
    if (res) res.status(200).send("File has been written successfully.");
  } catch (err) {
    console.error('Weekly stats write error:', err);
    if (!res) throw err; // let the cron runner record the failure
    res.status(500).json({ error: err.message });
  }
});
