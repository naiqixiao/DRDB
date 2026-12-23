const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");
const update = require("../services/systemUpdateService");

async function requireAdmin(req, res) {
  const personnel = await model.personnel.findByPk(req.userData?.id, {
    attributes: ["id", "Role", "Retired"],
  });
  if (!personnel || personnel.Retired || personnel.Role !== "Admin") {
    res.status(403).json({ message: "Only an active Administrator can update this system." });
    return null;
  }
  return personnel;
}

exports.getVersion = asyncHandler(async (req, res) => {
  res.json({ version: update.getCurrentVersion() });
});

exports.getStatus = asyncHandler(async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await update.getStatus());
});

exports.checkForUpdates = asyncHandler(async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await update.checkForUpdates());
});

exports.startUpdate = asyncHandler(async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const version = req.body?.version;
  if (typeof version !== "string" || !version.trim()) {
    return res.status(400).json({ message: "A version is required." });
  }
  try {
    res.status(202).json(await update.startUpdate(version.trim()));
  } catch (error) {
    if (error && error.status === 409) {
      return res.status(409).json({ message: error.message });
    }
    throw error;
  }
});
