const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const issuer = "DRDB";
const lifetime = 900;

function secret(name) {
  const value = process.env[name];
  if (!/^[a-fA-F0-9]{64}$/.test(value || "") || new Set(value.toLowerCase()).size < 8) {
    throw new Error(`${name} requires 32 random bytes encoded as 64 hex characters.`);
  }
  return Buffer.from(value, "hex");
}

// Bind sessions to the current password without exposing the stored hash.
function version(person) {
  return crypto.createHmac("sha256", secret("JWT_KEY"))
    .update(JSON.stringify(["session-v1", person.id, person.Password])).digest("hex");
}

function sign(id, email, ver, minutes, previousDeadline) {
  const iat = Math.floor(Date.now() / 1000);
  const idleUntil = previousDeadline ?? iat + minutes * 60;
  const exp = Math.min(iat + lifetime, idleUntil);
  return jwt.sign({ id, email, ver, iat, exp, idleUntil }, secret("JWT_KEY"), { algorithm: "HS256", issuer });
}

function issue(person, minutes = 15) {
  return sign(person.id, person.Email, version(person), minutes);
}

// Keep the verified password version, so a password change during renewal still ends the session.
function renew(claims, minutes = 15, passive = false, age = 0) {
  // Rotating a short-lived token in an idle browser must never extend the session.
  const deadline = passive ? (claims.idleUntil ?? claims.exp)
    : Math.floor((Date.now() - age) / 1000) + minutes * 60;
  return sign(claims.id, claims.email, claims.ver, minutes, deadline);
}

function verify(token) {
  const claims = jwt.verify(token, secret("JWT_KEY"), {
    algorithms: ["HS256"], issuer, maxAge: lifetime,
  });
  if (!Number.isSafeInteger(claims.id) || claims.id < 1 || !claims.email ||
      !Number.isSafeInteger(claims.iat) || claims.iat > Date.now() / 1000 ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= claims.iat ||
      claims.exp - claims.iat > lifetime) throw new Error("Invalid session");
  return claims;
}

// An emailed temporary password. Nothing is stored and the current password keeps working
// until this one is used. Any password or email change ends it, as does the end of the next clock hour.
const resetHour = 3600000;
function resetPassword(person, hour = Math.floor(Date.now() / resetHour)) {
  return crypto.createHmac("sha256", secret("JWT_KEY"))
    .update(JSON.stringify(["reset-v1", person.id, person.Email, person.Password, hour])).digest("base64url").slice(0, 22);
}

function isResetPassword(person, value) {
  const hour = Math.floor(Date.now() / resetHour);
  const given = Buffer.from(value);
  return [hour, hour - 1].some(sent => {
    const expected = Buffer.from(resetPassword(person, sent));
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

module.exports = { secret, issue, renew, verify, version, resetPassword, isResetPassword };
