const asyncHandler = require("express-async-handler");
const model = require("../models/DRDB");
const { initialize } = require("../services/aiSettings");
const { clearCache, variantsFor } = require("../services/openingVariantService");
const { MOMENT_BY_ID } = require("../utils/emailOpenings");

exports.admin = asyncHandler(async (req, res, next) => {
  const user = await model.personnel.findByPk(req.userData.id, { attributes: ["Role", "Active", "Retired"] });
  if (!user?.Active || user.Retired || user.Role !== "Admin") return res.sendStatus(403);
  res.set("Cache-Control", "no-store");
  next();
});

exports.read = (req, res) => res.json(initialize().read());
exports.save = async (req, res) => {
  try {
    const reset = req.body.reset === true;
    const result = initialize().save(req.body.changes, reset, req.body.confirmDestinations);
    clearCache();
    await require("../services/settingsAudit")(req.userData.id, reset ? "restored AI defaults" : "updated AI settings",
      reset ? ["AI settings"] : Object.keys(req.body.changes));
    res.json(result);
  } catch (error) {
    if (error.destinations) return res.status(409).json({ message: error.message, destinations: error.destinations });
    if (error instanceof TypeError) return res.status(400).json({ message: error.message });
    res.status(500).json({ message: "Could not save AI settings. Check the server data directory." });
  }
};
exports.test = asyncHandler(async (req, res) => {
  if (process.env.AI_OPENING_ENABLED !== "true") return res.status(400).json({ message: "Enable and save AI openings first." });
  clearCache();
  const variants = await variantsFor(MOMENT_BY_ID.summer);
  if (!variants.length) return res.status(502).json({ message: "No usable wording returned. Check the provider, model and server log." });
  res.json({ example: variants[0] });
});
