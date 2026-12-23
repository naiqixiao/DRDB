const log = require("../controllers/log");

// Never include configuration values, connection errors or request bodies.
module.exports = async function audit(actorId, action, keys) {
  const note = "Admin " + actorId + " " + action + ": " + keys.join(", ");
  try {
    await log.createLog("System settings", { Name: "Admin " + actorId }, note);
  } catch {
    console.warn("Activity log unavailable.", note);
  }
};
