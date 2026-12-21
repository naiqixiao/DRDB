const { DataTypes } = require("sequelize");
const { hasColumn, isDuplicateColumn } = require("./schemaColumns");

module.exports = async function patchTrainingSchema(queryInterface) {
  const columns = await queryInterface.describeTable("Family");
  if (hasColumn(columns, "TrainingSessionId")) return;
  try {
    await queryInterface.addColumn("Family", "TrainingSessionId", {
      type: DataTypes.INTEGER, allowNull: true,
      references: { model: "TrainingSession", key: "id" },
      onDelete: "RESTRICT",
    });
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }
};
