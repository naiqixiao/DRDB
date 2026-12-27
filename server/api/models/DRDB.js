const config = require("../../config/general");

const sequelize = config.sequelize;
const log = require("../controllers/log");

sequelize
  .authenticate()
  .then(() => {
    console.log("Database connection has been established successfully.");
  })
  .catch((err) => {
    console.error("Unable to connect to the database:", err);
  });

// Family, Child, Conversations
const Family = sequelize.import("../models/SequelizeAuto/Family");
const Child = sequelize.import("../models/SequelizeAuto/Child");
const Sibling = sequelize.import("../models/SequelizeAuto/Sibling");
const Conversations = sequelize.import(
  "../models/SequelizeAuto/Conversations.js"
);

Family.hasMany(Child, {
  foreignKey: "FK_Family",
});
Child.belongsTo(Family, {
  foreignKey: "FK_Family",
});

Family.hasMany(Conversations, {
  foreignKey: "FK_Family",
});

Conversations.belongsTo(Family, {
  foreignKey: "FK_Family",
});

Child.belongsToMany(Child, {
  as: "child",
  through: "Sibling",
  foreignKey: "FK_Child",
  otherKey: "Sibling",
});
Child.belongsToMany(Child, {
  as: "sibling",
  through: "Sibling",
  foreignKey: "Sibling",
  otherKey: "FK_Child",
});

// Personnel, Study, Experimenter, Lab, TestingRoom

const Lab = sequelize.import("../models/SequelizeAuto/Lab");
const Personnel = sequelize.import("../models/SequelizeAuto/Personnel");
const TrainingSession = sequelize.import("../models/trainingSession");
TrainingSession.belongsTo(Personnel, { foreignKey: "FK_Personnel", onDelete: "RESTRICT" });
TrainingSession.belongsTo(Lab, { foreignKey: "FK_Lab", onDelete: "RESTRICT" });
Family.belongsTo(TrainingSession, { foreignKey: "TrainingSessionId", onDelete: "RESTRICT" });
exports.trainingSession = TrainingSession;
const TrainingVerification = sequelize.import("../models/trainingVerification");
TrainingVerification.belongsTo(Personnel, { foreignKey: "FK_Personnel", onDelete: "CASCADE" });
exports.trainingVerification = TrainingVerification;
const TrainingResult = sequelize.import("../models/trainingResult");
TrainingResult.belongsTo(Personnel, { foreignKey: "FK_Personnel", onDelete: "CASCADE" });
TrainingResult.belongsTo(Lab, { foreignKey: "FK_Lab", onDelete: "CASCADE" });
exports.trainingResult = TrainingResult;

const Study = sequelize.import("../models/SequelizeAuto/Study");
const StudyAgeGroup = sequelize.import("../models/SequelizeAuto/StudyAgeGroup");
const Experimenter = sequelize.import("../models/SequelizeAuto/Experimenter");
const TestingRoom = sequelize.import("../models/SequelizeAuto/TestingRoom");
const ScheduledJobSetting = sequelize.import(
  "../models/SequelizeAuto/ScheduledJobSetting"
);
const SystemSetting = sequelize.import(
  "../models/SequelizeAuto/SystemSetting"
);
const PersonnelHistory = sequelize.import("../models/SequelizeAuto/PersonnelHistory");

Lab.hasMany(Personnel, {
  foreignKey: "FK_Lab",
});
Personnel.belongsTo(Lab, {
  foreignKey: "FK_Lab",
});
Personnel.hasMany(PersonnelHistory, { foreignKey: "FK_Personnel", as: "HistoryEntries" });
PersonnelHistory.belongsTo(Personnel, { foreignKey: "FK_Personnel" });
Lab.hasMany(PersonnelHistory, { foreignKey: "FK_Lab" });
PersonnelHistory.belongsTo(Lab, { foreignKey: "FK_Lab" });
Study.hasMany(PersonnelHistory, { foreignKey: "FK_Study" });
PersonnelHistory.belongsTo(Study, { foreignKey: "FK_Study" });

Lab.hasMany(Study, {
  foreignKey: "FK_Lab",
});
Study.belongsTo(Lab, {
  foreignKey: "FK_Lab",
});

Lab.hasMany(Family, {
  foreignKey: "AssignedLab",
});
Family.belongsTo(Lab, {
  foreignKey: "AssignedLab",
});

Lab.hasMany(TestingRoom, {
  foreignKey: "FK_Lab",
});
TestingRoom.belongsTo(Lab, {
  foreignKey: "FK_Lab",
});

Lab.hasMany(ScheduledJobSetting, {
  foreignKey: "FK_Lab",
});
ScheduledJobSetting.belongsTo(Lab, {
  foreignKey: "FK_Lab",
});

Personnel.hasMany(Study, {
  foreignKey: "FK_Personnel",
  as: "StudyinCharge",
});
Study.belongsTo(Personnel, {
  foreignKey: "FK_Personnel",
  as: "PointofContact",
});

Personnel.belongsToMany(Study, {
  through: "Experimenter",
  foreignKey: "FK_Experimenter",
  otherKey: "FK_Study",
  as: "AssignedStudies",
});
Study.belongsToMany(Personnel, {
  through: "Experimenter",
  foreignKey: "FK_Study",
  otherKey: "FK_Experimenter",
  as: "Experimenters",
});

// Age Groups (One-to-Many)
Study.hasMany(StudyAgeGroup, { foreignKey: "FK_Study", as: "AgeGroups" });
StudyAgeGroup.belongsTo(Study, { foreignKey: "FK_Study" });

// Prerequisites (Many-to-Many self-referencing)
// Some deployments do not have createdAt/updatedAt on this junction table.
const StudyPrerequisites = sequelize.define('StudyPrerequisites', {}, { timestamps: false, tableName: 'StudyPrerequisites' });

Study.belongsToMany(Study, {
  as: "Prerequisites",
  through: StudyPrerequisites,
  foreignKey: "StudyId",
  otherKey: "RequirementId",
});

// Exclusions (Many-to-Many self-referencing)
// Some deployments do not have createdAt/updatedAt on this junction table.
const StudyExclusions = sequelize.define('StudyExclusions', {}, { timestamps: false, tableName: 'StudyExclusions' });

Study.belongsToMany(Study, {
  as: "Exclusions",
  through: StudyExclusions,
  foreignKey: "StudyId",
  otherKey: "ExcludedId",
});

Family.belongsTo(Personnel, {
  foreignKey: "CreatedBy",
});
Personnel.hasMany(Family, {
  foreignKey: "CreatedBy",
});

Family.belongsTo(Personnel, {
  foreignKey: "UpdatedBy",
});
Personnel.hasMany(Family, {
  foreignKey: "UpdatedBy",
});

// Schedule & Appointment
const Schedule = sequelize.import("../models/SequelizeAuto/Schedule");
const Appointment = sequelize.import("../models/SequelizeAuto/Appointment");
const ExperimenterAssignment = sequelize.import(
  "../models/SequelizeAuto/ExperimenterAssignment"
);
const SecondExperimenterAssignment = sequelize.import(
  "../models/SequelizeAuto/SecondExperimenterAssignment"
);

Appointment.belongsTo(Family, {
  foreignKey: "FK_Family",
});
Family.hasMany(Appointment, {
  foreignKey: "FK_Family",
});

Schedule.belongsTo(Family, {
  foreignKey: "FK_Family",
});
Family.hasMany(Schedule, {
  foreignKey: "FK_Family",
});

Appointment.belongsTo(Child, {
  foreignKey: "FK_Child",
});
Child.hasMany(Appointment, {
  foreignKey: "FK_Child",
});

Appointment.belongsTo(Study, {
  foreignKey: "FK_Study",
});
Study.hasMany(Appointment, {
  foreignKey: "FK_Study",
});

Appointment.belongsTo(Schedule, {
  foreignKey: "FK_Schedule",
});
Schedule.hasMany(Appointment, {
  foreignKey: "FK_Schedule",
});

Personnel.belongsToMany(Appointment, {
  through: "ExperimenterAssignment",
  foreignKey: "FK_Experimenter",
  otherKey: "FK_Appointment",
  as: "PrimaryExperimenterof",
});
Appointment.belongsToMany(Personnel, {
  through: "ExperimenterAssignment",
  foreignKey: "FK_Appointment",
  otherKey: "FK_Experimenter",
  as: "PrimaryExperimenter",
});

Personnel.belongsToMany(Appointment, {
  through: "SecondExperimenterAssignment",
  uniqueKey: "uniq_secondary_appointment_experimenter",
  foreignKey: "FK_Experimenter",
  otherKey: "FK_Appointment",
  as: "SecondaryExperimenterof",
});
Appointment.belongsToMany(Personnel, {
  through: "SecondExperimenterAssignment",
  uniqueKey: "uniq_secondary_appointment_experimenter",
  foreignKey: "FK_Appointment",
  otherKey: "FK_Experimenter",
  as: "SecondaryExperimenter",
});

Schedule.belongsTo(Personnel, {
  foreignKey: "ScheduledBy",
});
Personnel.hasMany(Schedule, {
  foreignKey: "ScheduledBy",
});

// Feedback
const Feedback = sequelize.import("../models/SequelizeAuto/Feedback");
Feedback.belongsTo(Personnel, {
  foreignKey: "CreatedBy",
});

// Re-engagement exceptions (created by sync on startup; MySQL/migrate_reengagement_exception.sql)
const ReengagementException = sequelize.import("../models/SequelizeAuto/ReengagementException");
ReengagementException.belongsTo(Child, { foreignKey: "FK_Child", onDelete: "CASCADE" });
Child.hasMany(ReengagementException, { foreignKey: "FK_Child", onDelete: "CASCADE" });
ReengagementException.belongsTo(Study, { foreignKey: "FK_Study", onDelete: "CASCADE" });
Study.hasMany(ReengagementException, { foreignKey: "FK_Study", onDelete: "CASCADE" });
ReengagementException.belongsTo(Personnel, { foreignKey: "CreatedBy", as: "Creator", constraints: false });
ReengagementException.belongsTo(Personnel, { foreignKey: "RevokedBy", as: "Revoker", constraints: false });

// Export models immediately (associations are already set up above)
exports.family = Family;
exports.child = Child;
exports.conversations = Conversations;
exports.study = Study;
exports.studyAgeGroup = StudyAgeGroup;
exports.appointment = Appointment;
exports.schedule = Schedule;
exports.lab = Lab;
exports.personnel = Personnel;
exports.experimenter = Experimenter;
exports.sibling = Sibling;
exports.experimenterAssignment = ExperimenterAssignment;
exports.experimenterAssignment_2nd = SecondExperimenterAssignment;
exports.feedback = Feedback;
exports.testingRoom = TestingRoom;
exports.scheduledJobSetting = ScheduledJobSetting;
exports.systemSetting = SystemSetting;
exports.personnelHistory = PersonnelHistory;
exports.reengagementException = ReengagementException;
exports.sequelize = sequelize;
Object.assign(exports, require("./familyEmailTracking")(sequelize));
Object.assign(exports, require("./scheduleTimeOffer")(sequelize));
Object.assign(exports, require("./scheduleEmail")(sequelize));
Object.assign(exports, require("./sms")(sequelize));
Object.assign(exports, require("./whatsapp")(sequelize));

const { seedDatabase } = require("../utils/seeder");
const { patchLegacyFamilySchemaIfNeeded } = require("../utils/familySchemaPatch");
const { seedPersonnelHistoryBaseline, reconcilePersonnelRoles } = require("../services/personnelHistoryService");

async function relaxLegacyStudyAgeConstraintsIfNeeded() {
  try {
    const queryInterface = sequelize.getQueryInterface();
    const columns = await queryInterface.describeTable("Study");

    const hasLegacyMinAge = Object.prototype.hasOwnProperty.call(columns, "MinAge");
    const hasLegacyMaxAge = Object.prototype.hasOwnProperty.call(columns, "MaxAge");

    if (!hasLegacyMinAge && !hasLegacyMaxAge) {
      return;
    }

    if (hasLegacyMinAge && columns.MinAge && columns.MinAge.allowNull === false) {
      await sequelize.query(
        "ALTER TABLE `Study` MODIFY COLUMN `MinAge` DECIMAL(10,2) NULL"
      );
      console.log("Adjusted legacy Study.MinAge to allow NULL for backward compatibility.");
    }

    if (hasLegacyMaxAge && columns.MaxAge && columns.MaxAge.allowNull === false) {
      await sequelize.query(
        "ALTER TABLE `Study` MODIFY COLUMN `MaxAge` DECIMAL(10,2) NULL"
      );
      console.log("Adjusted legacy Study.MaxAge to allow NULL for backward compatibility.");
    }
  } catch (error) {
    console.warn(
      "Could not auto-relax legacy Study MinAge/MaxAge constraints. " +
        "Please run migration manually if needed:",
      error.message
    );
  }
}

async function patchLegacyPersonnelSchemaIfNeeded() {
  try {
    const queryInterface = sequelize.getQueryInterface();
    const columns = await queryInterface.describeTable("Personnel");

    const hasTemporaryPassword = Object.prototype.hasOwnProperty.call(columns, "temporaryPassword");
    const hasZoomLink = Object.prototype.hasOwnProperty.call(columns, "ZoomLink");
    const hasRetired = Object.prototype.hasOwnProperty.call(columns, "Retired");

    if (!hasTemporaryPassword) {
      await sequelize.query(
        "ALTER TABLE `Personnel` ADD COLUMN `temporaryPassword` TINYINT NOT NULL DEFAULT 0 AFTER `updatedAt`"
      );
      console.log("Patched legacy Personnel table: added temporaryPassword.");
    }

    if (!hasZoomLink) {
      await sequelize.query(
        "ALTER TABLE `Personnel` ADD COLUMN `ZoomLink` VARCHAR(300) NULL AFTER `temporaryPassword`"
      );
      console.log("Patched legacy Personnel table: added ZoomLink.");
    }

    if (!hasRetired) {
      await sequelize.query(
        "ALTER TABLE `Personnel` ADD COLUMN `Retired` INT NOT NULL DEFAULT 0 AFTER `ZoomLink`"
      );
      console.log("Patched legacy Personnel table: added Retired.");
    }
  } catch (error) {
    console.warn(
      "Could not auto-patch legacy Personnel schema. " +
        "Please run migration manually if needed:",
      error.message
    );
  }
}

// Attempt each patch even if another startup step fails. On an existing
// database a sync/index error must not prevent unrelated column migrations.
// Reject the gate after all attempts so HTTP traffic cannot use a partial schema.
exports.schemaReady = (async () => {
  const failures = [];
  const steps = [
    ["Offer schema upgrade", () => require("../utils/offerSchemaPatch")(sequelize.getQueryInterface())],
    ["WhatsApp columns before sync", () => require("../utils/smsSchemaPatch").patchWhatsAppColumnsBeforeSync(sequelize.getQueryInterface())],
    ["Database synchronization", () => sequelize.sync({ force: false })],
    ["Lab timezone migration", () => require("../utils/labSchemaPatch").patchLabTimezoneSchema(sequelize.getQueryInterface())],
    ["Family schema migration", () => patchLegacyFamilySchemaIfNeeded(sequelize.getQueryInterface())],
    ["Training schema migration", () => require("../utils/trainingSchemaPatch")(sequelize.getQueryInterface())],
    ["Study schema migration", () => require("../utils/studySchemaPatch").patchStudyParticipationSchema(sequelize.getQueryInterface())],
    ["Direct recruitment migration", () => require("../utils/scheduleSchemaPatch").patchDirectReengagementSchema(sequelize.getQueryInterface())],
    ["Schedule closure migration", () => require("../utils/scheduleSchemaPatch").patchScheduleClosureSchema(sequelize.getQueryInterface())],
    ["Schedule email migration", () => require("../utils/scheduleEmailSchemaPatch").patchScheduleEmailSchema(sequelize.getQueryInterface())],
    ["Family email tracking migration", () => require("../utils/familyEmailSchemaPatch").patchFamilyEmailTrackingSchema(sequelize.getQueryInterface())],
    ["Text messaging migration", () => require("../utils/smsSchemaPatch").patchSmsSchema(sequelize.getQueryInterface())],
    ["Personnel last-login migration", () => require("../utils/personnelSchemaPatch").patchPersonnelLastLoginSchema(sequelize.getQueryInterface())],
  ];
  for (const [name, run] of steps) {
    try {
      const result = await run();
      if (result === false) throw new Error("See the migration error logged above.");
    } catch (error) {
      console.error(`[Startup] ${name} failed:`, error);
      failures.push(new Error(`${name}: ${error.message}`));
    }
  }
  if (failures.length) {
    throw new AggregateError(failures, failures.map(error => error.message).join("; "));
  }
})();

// Remaining patches and seeding continue in the background.
exports.schemaReady.then(async () => {
  
  try {
    await relaxLegacyStudyAgeConstraintsIfNeeded();
    await patchLegacyPersonnelSchemaIfNeeded();
    await require("../utils/charsetSchemaPatch").patchCharsetSchema(sequelize)
      .catch((error) => console.warn("[Startup] Character set check skipped:", error.message));
    await seedPersonnelHistoryBaseline(exports);
    await reconcilePersonnelRoles(exports);

    // SAFETY CHECK: Count how many labs or users exist
    // (Assuming 'lab' or 'user' is one of your exported models)
    const existingLabs = await exports.lab.count();

    if (existingLabs === 0) {
      console.log("🌱 Empty database detected. Running seeder...");
      // Pass the exports object so the seeder has access to all initialized models
      await seedDatabase(exports);
      console.log("✅ Seeding complete.");
    } else {
      console.log("⚡ Database already contains data. Skipping seeder.");
    }
  } catch (error) {
    console.error("❌ Error during startup sync/seeding:", error);
  }

}, () => {
  // server.js handles the failed schema gate; do not seed a partial schema.
});
