module.exports = (sequelize, DataTypes) => {
  const required = type => ({ type, allowNull: false });
  return sequelize.define("TrainingSession", {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    // Closed rows release the owner immediately and may hold a pending Google cleanup job.
    FK_Personnel: { type: DataTypes.INTEGER, unique: true, allowNull: true },
    FK_Lab: required(DataTypes.INTEGER),
    level: required(DataTypes.ENUM("basic", "full")),
    status: required(DataTypes.ENUM("provisioning", "active", "paused", "tearing_down", "failed", "closed")),
    operationId: required(DataTypes.UUID),
    googleAccountId: DataTypes.STRING,
    simulatedEmail: DataTypes.STRING,
    emailVerifiedAt: DataTypes.DATE,
    scenarioVersion: required(DataTypes.INTEGER),
    progress: required(DataTypes.JSON),
    lastActivityAt: required(DataTypes.DATE),
    expiresAt: required(DataTypes.DATE),
    lastError: DataTypes.STRING,
  }, {
    tableName: "TrainingSession",
    timestamps: true,
    indexes: [{ unique: true, fields: ["operationId"] }, { fields: ["status", "expiresAt"] }],
    validate: {
      ownerMatchesState() {
        if ((this.status === "closed") !== (this.FK_Personnel == null)) {
          throw new Error("Only closed training sessions can release their owner.");
        }
      },
    },
  });
};
