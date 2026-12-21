const model = require("../models/DRDB");

function conflict() {
  return Object.assign(new Error("Training session changed. Refresh status."), { status: 409 });
}

// A single unique-key lookup on every production request keeps all tabs in
// sync. Never trust a cached "working" flag or route a practice request here.
async function resolveAccess(userId, header, trainingMode) {
  if (!userId) throw Object.assign(new Error("Authentication required."), { status: 401 });
  const session = await model.trainingSession.findOne({
    where: { FK_Personnel: userId },
    attributes: ["id", "status", "expiresAt"],
    raw: true
  });
  if (!session || session.status === "paused") {
    if (header !== undefined || trainingMode === "true") throw conflict();
    return;
  }
  if (session.status !== "active" || +session.expiresAt <= Date.now() ||
      header !== String(session.id) || (trainingMode !== undefined && trainingMode !== "true")) {
    throw conflict();
  }
  throw Object.assign(new Error("Unavailable during training."), { status: 403 });
}

module.exports = { resolveAccess };
