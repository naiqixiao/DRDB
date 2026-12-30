const sessions = require("../services/sessionToken");

module.exports = async (req, res, next) => {
  const deny = () => res.status(401).json({ message: "Authentication Failed." });
  let claims;
  try {
    const match = /^Bearer (\S+)$/i.exec(req.headers.authorization || "");
    if (!match) return deny();
    claims = sessions.verify(match[1]);
  } catch {
    return deny();
  }
  try {
    const person = await require("../models/DRDB").personnel.findByPk(claims.id, {
      attributes: ["id", "Email", "Password", "Active", "Retired", "Role", "FK_Lab", "temporaryPassword"],
    });
    if (!person || person.id !== claims.id || Number(person.Active) !== 1 ||
        Number(person.Retired) !== 0 || person.Email !== claims.email ||
        !person.Password || claims.ver !== sessions.version(person)) return deny();
    req.userData = { id: person.id, email: person.Email, role: person.Role, lab: person.FK_Lab };
    req.sessionClaims = claims;
    if (person.temporaryPassword && !["/changePassword", "/logout", "/checklogin"].includes(req.path)) {
      return res.status(403).json({ message: "Change your temporary password first." });
    }
  } catch (error) {
    return next(error);
  }
  next();
};
