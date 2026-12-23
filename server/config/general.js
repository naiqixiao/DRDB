const Sequelize = require("sequelize");

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });

const timeZone = process.env.TIMEZONE || "America/Toronto";
const databaseName = process.env.DB_NAME || "DRDB";

// Keep Node's local-time parsing/formatting aligned with Sequelize. Without
// this, a container running in UTC can interpret a timezone-less appointment
// differently from the database connection.
process.env.TZ = timeZone;

exports.URL = process.env.URL || "http://localhost:8080";
exports.timeZone = timeZone;
exports.otherRequirement = process.env.OTHER_REQUIREMENT || "";
exports.DBName = databaseName;
exports.frontendURL = (process.env.FRONTEND_URL || "http://localhost:8080")
  .split(",")
  .map((url) => url.trim())
  .filter(Boolean);

exports.sequelize = new Sequelize(
  databaseName,
  process.env.DB_USER || "drdb",
  process.env.DB_PASS || "",
  {
    host: process.env.DB_HOST || "localhost",
    ...(process.env.DB_PORT ? { port: Number(process.env.DB_PORT) } : {}),
    dialect: process.env.DB_DIALECT || "mariadb",
    logging: false,
    // charset/collate apply to tables sync creates, whatever the database default.
    define: { freezeTableName: true, charset: "utf8mb4", collate: "utf8mb4_unicode_ci" },
    timezone: timeZone,
    pool: { max: 10, min: 0, acquire: 30000, idle: 10000 },
  }
);
