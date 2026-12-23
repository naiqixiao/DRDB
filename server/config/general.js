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

const dialect = process.env.DB_DIALECT || "mariadb";

exports.sequelize = new Sequelize(
  databaseName,
  process.env.DB_USER || "drdb",
  process.env.DB_PASS || "",
  {
    host: process.env.DB_HOST || "localhost",
    ...(process.env.DB_PORT ? { port: Number(process.env.DB_PORT) } : {}),
    dialect,
    // Sequelize parses JSON columns itself. From MariaDB 10.5 the driver also
    // parses them by default, and the second parse fails every read.
    ...(dialect === "mariadb" ? { dialectOptions: { autoJsonMap: false } } : {}),
    logging: false,
    // charset/collate apply to tables sync creates, whatever the database default.
    define: { freezeTableName: true, charset: "utf8mb4", collate: "utf8mb4_unicode_ci" },
    timezone: timeZone,
    pool: { max: 10, min: 0, acquire: 30000, idle: 10000 },
  }
);
