const model = require("../models/DRDB");
const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");
const audit = require("../services/settingsAudit");
const RESET_REQUIRED = "!reset-required:";
const sessions = require("../services/sessionToken");
const { getSessionIdleMinutes } = require("../services/operationsSettings");
const crypto = require("crypto");
const asyncHandler = require("express-async-handler");
const fs = require("fs");

const config = require("../../config/general");
const log = require("../controllers/log");
const { sendAdminEmail } = require("../utils/emailUtil");
const { buildWelcomeEmail, buildPasswordChangedEmail, buildPasswordResetEmail } = require("../utils/userTemplates");
const { recordPersonnelHistory } = require("../services/personnelHistoryService");

function resolveModel(...keys) {
  for (const key of keys) {
    if (model[key]) return model[key];
  }

  const sequelizeModels = model?.sequelize?.models || {};
  for (const key of keys) {
    if (sequelizeModels[key]) return sequelizeModels[key];
  }

  return null;
}

const { getEffectiveTimezone } = require("../services/timezoneService");

function getUserModels() {
  return {
    PersonnelModel: resolveModel("personnel", "Personnel"),
    LabModel: resolveModel("lab", "Lab"),
    StudyModel: resolveModel("study", "Study"),
    StudyAgeGroupModel: resolveModel("studyAgeGroup", "StudyAgeGroup"),
    ExperimenterModel: resolveModel("experimenter", "Experimenter"),
  };
}

function buildLabInclude() {
  const {
    PersonnelModel,
    LabModel,
    StudyModel,
    StudyAgeGroupModel,
    ExperimenterModel,
  } = getUserModels();

  if (!LabModel) return [];
  if (!StudyModel) return [{ model: LabModel }];

  const studyInclude = [];

  if (PersonnelModel) {
    studyInclude.push({ model: PersonnelModel, as: "PointofContact" });
    if (ExperimenterModel) {
      studyInclude.push({
        model: PersonnelModel,
        as: "Experimenters",
        through: { model: ExperimenterModel },
      });
    }
  }

  if (StudyAgeGroupModel) {
    // separate: avoids a multi-way cross product with the other to-many includes.
    studyInclude.push({ model: StudyAgeGroupModel, as: "AgeGroups", separate: true });
  }

  studyInclude.push({
    model: StudyModel,
    as: "Prerequisites",
    attributes: ["id", "StudyName"],
  });
  studyInclude.push({
    model: StudyModel,
    as: "Exclusions",
    attributes: ["id", "StudyName"],
  });

  return [
    {
      model: LabModel,
      include: [{ model: StudyModel, include: studyInclude }],
    },
  ];
}

exports.signup = asyncHandler(async (req, res) => {
  const logFolder = "api/logs";
  if (!fs.existsSync(logFolder)) {
    fs.mkdirSync(logFolder)
  }

  const { PersonnelModel } = getUserModels();
  if (!PersonnelModel) {
    return res.status(500).json({ error: "Personnel model is unavailable." });
  }

  try {
    const password = crypto.randomBytes(12).toString('base64url');

    const hashPassword = bcrypt.hashSync(password, 10);

    let newUser = { ...req.body, LastLogin: null };
    var User = req.body.User;

    newUser.Password = hashPassword;
    newUser.temporaryPassword = true;

    // check whether the user is in the system (previously being retired).
    const personnel = await PersonnelModel.findOne({
      where: {
        Email: req.body.Email,
      },
    });

    if (req.labScope && personnel && (personnel.FK_Lab !== req.labScope || !req.managedRoles.includes(personnel.Role))) {
      return res.sendStatus(403);
    }
    if (personnel && !personnel.Retired) {
      return res.status(400).send({
        message: "The entered information (Email or CalendarID) already exists in the system.\nPlease double check or enter new information.",
      });

    } else {

      if (!personnel) {
        const createdPersonnel = await PersonnelModel.create(newUser);
        await recordPersonnelHistory(model, {
          FK_Personnel: createdPersonnel.id, FK_Lab: createdPersonnel.FK_Lab,
          EventType: "joined", EffectiveDate: createdPersonnel.createdAt,
          Role: createdPersonnel.Role, CreatedBy: req.userData?.id || null,
        });
        newUser = createdPersonnel.toJSON();
      } else {
        newUser.Active = true;
        newUser.Retired = false;
        const [restored] = await PersonnelModel.update(newUser, {
          where: { id: personnel.id, Retired: true, ...(req.labScope && { FK_Lab: req.labScope, Role: personnel.Role }) },
        });
        if (!restored) return res.status(409).json({ message: "Account already restored." });
      }

      let warning = null;
      const welcomeEmail = buildWelcomeEmail(newUser.Name, newUser.Email, newUser.Role, password);
      try {
        await sendAdminEmail(welcomeEmail);
      } catch (emailError) {
        // Account creation should not fail if notification email delivery fails.
        warning = "User created, but welcome email could not be sent. Please verify admin Gmail OAuth setup.";
        console.error("Signup email error:", emailError);
      }

      // log
      await log.createLog("User Created", User, "created " + newUser.Email);

      if (warning) {
        return res.status(200).json({
          ...newUser,
          warning,
        });
      }

      res.status(200).send(newUser);
    }
  } catch (error) {
      console.error("Signup error:", error);
      if (
        error?.name === "SequelizeDatabaseError" &&
        /Unknown column|doesn't exist|ER_BAD_FIELD_ERROR/i.test(error?.message || "")
      ) {
        return res.status(500).json({
          error: "Database schema is out of date for Personnel. Please run migration patches and restart the server.",
          details: error.message,
        });
      }

      res.status(500).json({ error: error.message });
    }
});

exports.signupBatch = asyncHandler(async (req, res) => {
  const logFolder = "api/logs";
  if (!fs.existsSync(logFolder)) {
    fs.mkdirSync(logFolder)
  }

  const { PersonnelModel } = getUserModels();
  if (!PersonnelModel) {
    return res.status(500).json({ error: "Personnel model is unavailable." });
  }

  const User = req.body.User;

  for (var i = 0; i < req.body.newUsers.length; i++) {

    const newUser = { ...req.body.newUsers[i], LastLogin: null };

    try {

      // check whether the user is in the system (previously being retired).
      const personnel = await PersonnelModel.findOne({
        where: {
          Email: newUser.Email,
        }
      });

      if (req.labScope && personnel && (personnel.FK_Lab !== req.labScope || !req.managedRoles.includes(personnel.Role))) {
        return res.sendStatus(403);
      }
      if (personnel && !personnel.Retired) {
        // Skip duplicates without sending a second response for the batch.
        continue;
      } else {

        const password = crypto.randomBytes(12).toString('base64url');

        const hashPassword = bcrypt.hashSync(password, 10);

        newUser.Password = hashPassword;
        newUser.temporaryPassword = true;

        if (!personnel) {

          newUser.FK_Lab = req.body.lab
          const createdPersonnel = await PersonnelModel.create(newUser);
          await recordPersonnelHistory(model, {
            FK_Personnel: createdPersonnel.id, FK_Lab: createdPersonnel.FK_Lab,
            EventType: "joined", EffectiveDate: createdPersonnel.createdAt,
            Role: createdPersonnel.Role, CreatedBy: req.userData?.id || null,
          });

        } else {

          newUser.Active = true;
          newUser.Retired = false;
          const [restored] = await PersonnelModel.update(newUser, {
            where: { id: personnel.id, Retired: true, ...(req.labScope && { FK_Lab: req.labScope, Role: personnel.Role }) },
          });
          if (!restored) continue;

        }

        const welcomeEmail = buildWelcomeEmail(newUser.Name, newUser.Email, newUser.Role, password);
        try {
          await sendAdminEmail(welcomeEmail);
        } catch (emailError) {
          // Keep batch creation resilient when email service is unavailable.
          console.error("Signup batch email error:", emailError);
        }

        // log
        await log.createLog("User Created", User, "created " + newUser.Email);

        }
      } catch (error) {
        console.error("Signup batch error:", error);
        // We continue with other users even if one fails, but we don't send a response yet
      }

  }

  res.status(200).send('user created!');

});

exports.login = asyncHandler(async (req, res) => {

  const { Email, Password } = req.body;
  if (typeof Email !== "string" || typeof Password !== "string") return res.sendStatus(400);
  const { PersonnelModel } = getUserModels();
  if (!PersonnelModel) {
    return res.status(500).send({ error: "Personnel model is unavailable." });
  }

  const personnel = await PersonnelModel.findOne({
    where: {
      Email: Email,
      Active: 1, Retired: false
    },
    include: buildLabInclude(),
  });

  const personnelLab = personnel?.Lab || personnel?.lab || null;
  const labName = personnelLab?.LabName || "Unknown";

  if (!personnel) {
    // log the login information.

    await log.createLog("Not Exist", {}, Email + " does not exist (or has been retired)");

    return res.status(401).send({
      error: "The login information was incorrect",
    });
  }

  const forced = personnel.Password.startsWith(RESET_REQUIRED);
  let isPasswordValid = !forced && bcrypt.compareSync(Password, personnel.Password);

  // An emailed temporary password replaces the current one only now, when it is used.
  if (!isPasswordValid && sessions.isResetPassword(personnel, Password)) {
    const reset = { Password: bcrypt.hashSync(Password, 10), temporaryPassword: 1 };
    const [changed] = await PersonnelModel.update(reset, {
      where: { id: personnel.id, Password: personnel.Password, Active: 1, Retired: false },
    });
    if (changed === 1) {
      Object.assign(personnel, reset);
      isPasswordValid = true;
    }
  }

  if (!isPasswordValid && forced) {
    return res.status(401).json({ error: "Your administrator requires a new password. Enter your email and select Forgot your password? to get a temporary password." });
  }
  if (!isPasswordValid) {

    // log the login information.
    personnel.LabName = labName;

    await log.createLog("Login Error", personnel, "login password mismatched");

    return res.status(401).send({
      error: "The login information was incorrect",
    });
  }

  const token = sessions.issue(personnel, await getSessionIdleMinutes());

  // The nightly auto-retire job reads LastLogin to find long-dormant accounts.
  // Bookkeeping must never lock someone out of their login, so failures only
  // warn. If retirement won the row lock, do not issue a stale session.
  try {
    const where = { id: personnel.id, Retired: false, Password: personnel.Password };
    const [changed] = await PersonnelModel.update({ LastLogin: new Date() }, { where, silent: true });
    // MySQL may report zero changes for two logins in the same second.
    if (changed === 0 && !await PersonnelModel.findOne({ where, attributes: ["id"] })) {
      return res.status(401).send({ error: "The login information was incorrect" });
    }
  } catch (error) {
    console.error("Could not record last login for personnel:", error);
  }

  // log the login information.
  personnel.LabName = labName;
  await log.createLog("Log in", personnel, "logged in successfully!");

  // Fetch system settings to check for first run
  const SystemSettingModel = resolveModel("systemSetting", "SystemSetting");
  let isFirstRun = false;
  if (SystemSettingModel) {
    const firstRunSetting = await SystemSettingModel.findOne({ where: { SettingKey: "isFirstRun" } });
    if (firstRunSetting && firstRunSetting.SettingValue === "true") {
      isFirstRun = true;
    }
  }

  res.status(200).send({
    message: "Auth succsessful.",
    temporaryPassword: personnel.temporaryPassword,
    isFirstRun: isFirstRun,
    name: personnel.Name,
    user: personnel.Email,
    userID: personnel.id,
    role: personnel.Role,
    lab: personnel.FK_Lab,
    labName: labName,
    labEmail: personnelLab?.Email,
    token: token,
    studies: personnelLab?.Studies || [],
    emailOpening: personnelLab?.EmailOpening,
    emailClosing: personnelLab?.EmailClosing,
    TYEmail: personnelLab?.TYEmail,
    location: personnelLab?.Location,
    transportationInstructions: personnelLab?.TransportationInstructions,
    ZoomLink: personnel.ZoomLink,
    timeZone: await getEffectiveTimezone(personnel.FK_Lab)
  });
});

exports.loginChecked = asyncHandler(async (req, res) => {
  res.send("the user already logged in.");
});

exports.renewSession = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const minutes = await getSessionIdleMinutes();
  const age = req.body?.activityAgeMs ?? 0;
  if (!Number.isSafeInteger(age) || age < 0) return res.sendStatus(400);
  if (age >= minutes * 60000) return res.sendStatus(401);
  res.json({ token: sessions.renew(req.sessionClaims, minutes, req.body?.passive === true, age) });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const logFolder = "api/logs";
  if (!fs.existsSync(logFolder)) {
    fs.mkdirSync(logFolder)
  }

  const { Email, Password, newPassword, User } = req.body;
  if (typeof Email !== "string" || Email.toLowerCase() !== req.userData.email.toLowerCase()) return res.sendStatus(403);
  if (typeof newPassword !== "string" || !newPassword || newPassword === Password) return res.sendStatus(400);
  const { PersonnelModel } = getUserModels();
  if (!PersonnelModel) {
    return res.status(500).send({ error: "Personnel model is unavailable." });
  }

  const personnel = await PersonnelModel.findOne({
    where: {
      Email: Email,
      Active: 1, Retired: false
    },
    include: buildLabInclude(),
  });

  const personnelLab = personnel?.Lab || personnel?.lab || null;
  const labName = personnelLab?.LabName || "Unknown";

  if (!personnel) {
    return res.status(401).send({
      error: "The login information was either incorrect or removed from the system.",
    });
  }

  const isPasswordValid = bcrypt.compareSync(Password, personnel.Password);

  if (!isPasswordValid) {
    return res.status(403).send({
      error: "The login information was incorrect",
    });
  }

  const hashNewPassword = bcrypt.hashSync(newPassword, 10);

  try {
    const [changed] = await PersonnelModel.update(
      { Password: hashNewPassword, temporaryPassword: false },
      { where: { id: req.userData.id, Email: personnel.Email, Password: personnel.Password, Active: 1, Retired: false } }
    );
    if (changed !== 1) return res.sendStatus(401);

    const token = sessions.issue({ id: personnel.id, Email: personnel.Email, Password: hashNewPassword }, await getSessionIdleMinutes());

    res.status(200).send({
      message: "Password update succsessful!",
      token: token,
      name: personnel.Name,
      user: personnel.Email,
      userID: personnel.id,
      role: personnel.Role,
      lab: personnel.FK_Lab,
      labName: labName,
      labEmail: personnelLab?.Email,
      studies: personnelLab?.Studies || [],
      emailOpening: personnelLab?.EmailOpening,
      emailClosing: personnelLab?.EmailClosing,
      TYEmail: personnelLab?.TYEmail,
      location: personnelLab?.Location,
      transportationInstructions: personnelLab?.TransportationInstructions,
      timeZone: await getEffectiveTimezone(personnel.FK_Lab)
    });


    const pwChangedEmail = buildPasswordChangedEmail(personnel.Name, personnel.Email);
    await sendAdminEmail(pwChangedEmail);

    // log
    await log.createLog("Change Password", User, "chagned password");

  } catch (error) {
    console.error("Change password error:", error);
    res.status(500).json({ error: error.message });
  }
});

// Limits how often a stranger can fill someone's inbox with reset emails.
const RESET_EMAIL_INTERVAL = 5 * 60 * 1000;
const resetEmailsSent = new Map();

// One transaction revokes all pre-reset JWTs and emailed credentials because
// both are bound to the stored password. No shared login password is created.
exports.forcePasswordReset = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword, confirmation } = req.body || {};
  if (confirmation !== "RESET ALL" || typeof currentPassword !== "string" || !currentPassword ||
      typeof newPassword !== "string" || [...newPassword.trim()].length < 8 ||
      Buffer.byteLength(newPassword) > 72) {
    return res.status(400).json({ error: "Confirm the reset and choose a new password of at least 8 characters and at most 72 bytes." });
  }
  const id = req.userData.id;
  const actor = await model.personnel.findByPk(id);
  if (!actor?.Active || actor.Retired || actor.temporaryPassword || actor.Role !== "Admin" ||
      sessions.version(actor) !== req.sessionClaims.ver || !await bcrypt.compare(currentPassword, actor.Password)) {
    return res.status(403).json({ error: "Check your current Admin password and try again." });
  }
  if (await bcrypt.compare(newPassword, actor.Password)) {
    return res.status(400).json({ error: "Choose a different password." });
  }
  const hash = await bcrypt.hash(newPassword, 10);
  const marker = RESET_REQUIRED + crypto.randomBytes(32).toString("hex");
  let affected;
  try {
    affected = await model.sequelize.transaction(async transaction => {
      // Catch concurrent changes to the administrator before invalidating anyone.
      const [updated] = await model.personnel.update({ Password: hash, temporaryPassword: false }, {
        where: { id, Email: actor.Email, Password: actor.Password, Role: "Admin", Active: 1, Retired: false, temporaryPassword: false },
        transaction,
      });
      if (updated !== 1) throw new Error("Admin changed");
      const [others] = await model.personnel.update({ Password: marker, temporaryPassword: true }, {
        where: { id: { [Op.ne]: id }, Retired: false }, transaction,
      });
      return others + 1;
    });
  } catch {
    return res.status(409).json({ error: "Could not complete the reset. Check your session and try again." });
  }
  resetEmailsSent.clear();
  await audit(id, "required a password reset across all labs", [affected + " accounts"]);
  res.set("Cache-Control", "no-store").json({ affected });
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const { PersonnelModel, LabModel } = getUserModels();
  if (!PersonnelModel) {
    return res.status(500).send({ error: "Personnel model is unavailable." });
  }

  const { Email } = req.body;
  if (typeof Email !== "string" || !Email.trim()) return res.sendStatus(400);
  const personnel = await PersonnelModel.findOne({
    where: {
      Email: Email,
      Active: 1, Retired: false
    },
    include: LabModel ? [{ model: LabModel, attributes: ["LabName"] }] : [],
  });

  if (!personnel) {
    return res.status(401).send({
      error: "The login information was either incorrect or removed from the system.",
    });
  }

  const forced = personnel.Password.startsWith(RESET_REQUIRED);
  const last = resetEmailsSent.get(personnel.id);
  const version = sessions.version(personnel);
  if (last?.version !== version || Date.now() - last.time >= RESET_EMAIL_INTERVAL) {
    resetEmailsSent.set(personnel.id, { time: Date.now(), version });
    try {
      await sendAdminEmail(buildPasswordResetEmail(personnel.Name, personnel.Email, sessions.resetPassword(personnel), forced));
    } catch (error) {
      resetEmailsSent.delete(personnel.id);
      console.error("Reset password error:", error);
      return res.status(503).json({
        error: "The email could not be sent, so your password has not changed. Ask your administrator for help.",
      });
    }

    // log
    personnel.LabName = (personnel.Lab || personnel.lab)?.LabName;
    await log.createLog("Change Reset", personnel, "requested a temporary password");
  }

  res.status(200).send({
    message: "Temporary password sent.",
    forced,
  });
});

exports.logout = asyncHandler(async (req, res) => {
  const User = req.body
  await log.createLog("Log out", User, "log out the system.");

  res.status(200).send('log out sucessfully.')
})
