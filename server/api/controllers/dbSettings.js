const { admin } = require("./aiSettings");
const database = require("../services/dbSettings");
const audit = require("../services/settingsAudit");

exports.admin = [admin, (req, res, next) => {
  if (database.isDemo()) return res.status(403).json({ message: "Database settings are disabled in demo mode." });
  next();
}];

exports.read = (req, res) => res.json(database.initialize().read());

exports.save = async (req, res) => {
  try {
    const result = await database.initialize().save(req.body || {});
    const reset = req.body.reset === true;
    await audit(req.userData.id, reset ? "restored database defaults" : "saved database settings",
      reset ? ["all fields"] : Object.keys(req.body.changes));
    res.json(result);
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ message: error.message });
    res.status(500).json({ message: "Could not save database settings. Check the server data directory." });
  }
};

exports.test = async (req, res) => {
  try {
    await database.initialize().testConnection(req.body || {});
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ message: error.message });
    res.status(500).json({ message: "Could not test the database connection." });
  }
};
