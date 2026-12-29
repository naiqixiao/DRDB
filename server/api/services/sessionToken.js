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

function issue(person) {
  return jwt.sign({ id: person.id, email: person.Email, ver: version(person) },
    secret("JWT_KEY"), { algorithm: "HS256", issuer, expiresIn: lifetime });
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

module.exports = { secret, issue, verify, version };
