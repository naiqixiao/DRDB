module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    "TrainingVerification",
    {
      FK_Personnel: { type: DataTypes.INTEGER, primaryKey: true },
      purpose: { type: DataTypes.STRING(16), primaryKey: true },
      payload: { type: DataTypes.JSON, allowNull: false },
      expiresAt: { type: DataTypes.DATE, allowNull: false }
    },
    { tableName: "TrainingVerification", timestamps: false, indexes: [{ fields: ["expiresAt"] }] }
  );
