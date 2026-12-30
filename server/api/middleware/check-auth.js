const verifyToken = require("./verify-token");
const { resolveAccess } = require("../services/trainingService");

module.exports = (req, res, next) => verifyToken(req, res, (error) => {
  if (error) return next(error);
  resolveAccess(req.userData.id, req.get("X-Training-Session"), req.query.trainingMode)
    .then(() => next()).catch(next);
});
