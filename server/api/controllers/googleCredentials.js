const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");
const database = require("../services/dbSettings");
const audit = require("../services/settingsAudit");
const credentials = require("../services/googleCredentials");
const { admin } = require("./aiSettings");

// Same database check as dbSettings / aiSettings: an active, non-retired
// Admin, looked up on every request (never the token's role).
const demoRefused = (req, res, next) => {
  if (database.isDemo()) {
    return res.status(403).json({ message: "Google credentials cannot be changed in demo mode." });
  }
  next();
};

const trainingRefused = asyncHandler(async (req, res, next) => {
  const session = await model.trainingSession.findOne({
    where: { FK_Personnel: req.userData.id },
    attributes: ["id", "status", "expiresAt"],
    raw: true,
  });
  if (session && session.status === "active" && +session.expiresAt > Date.now()) {
    return res.status(403).json({ message: "Google credentials cannot be changed during a training session." });
  }
  next();
});

exports.guard = [admin, demoRefused, trainingRefused];

const sendError = (res, error) => {
  if (error instanceof credentials.GoogleCredentialsError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Google credentials error:", error?.message || error);
  return res.status(500).json({ message: "Could not process the Google credentials file. Nothing was saved." });
};

exports.status = asyncHandler(async (req, res) => {
  res.json(credentials.readInstalledStatus());
});

exports.check = asyncHandler(async (req, res) => {
  try {
    res.json(await credentials.checkCredentials(req.body?.file, { origin: req.body?.origin }));
  } catch (error) {
    sendError(res, error);
  }
});

exports.install = asyncHandler(async (req, res) => {
  try {
    const result = await credentials.installCredentials(req.body?.file, {
      origin: req.body?.origin,
      confirm: req.body?.confirm === true,
    });
    // Audit without any values from the file.
    await audit(req.userData.id, "installed Google credentials", ["credentials file"]);
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});
