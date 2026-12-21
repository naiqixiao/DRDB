// One minimal record per ended attempt. This contains no practice records,
// participant inboxes, Google resource identifiers or free-form notes.
module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    "TrainingResult",
    {
      sessionId: { type: DataTypes.INTEGER, primaryKey: true },
      FK_Personnel: { type: DataTypes.INTEGER, allowNull: false },
      FK_Lab: { type: DataTypes.INTEGER, allowNull: false },
      level: { type: DataTypes.ENUM("basic", "full"), allowNull: false },
      hasStudy: { type: DataTypes.BOOLEAN, allowNull: false },
      milestones: { type: DataTypes.JSON, allowNull: false },
      lastActivityAt: { type: DataTypes.DATE, allowNull: false },
      endedAt: { type: DataTypes.DATE, allowNull: false }
    },
    {
      tableName: "TrainingResult",
      timestamps: false,
      indexes: [{ fields: ["FK_Lab", "FK_Personnel", "sessionId"] }]
    }
  );
