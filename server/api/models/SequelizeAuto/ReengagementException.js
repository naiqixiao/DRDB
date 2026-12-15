/* jshint indent: 1 */

// Permission to recruit a child again for a study they already had an
// appointment for. See docs/family-reengagement-plan.md.
// Active = not revoked, not expired, not used. Rows are never deleted.
module.exports = function(sequelize, DataTypes) {
	return sequelize.define('ReengagementException', {
		id: { autoIncrement: true, type: DataTypes.INTEGER, allowNull: false, primaryKey: true },
		FK_Child: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Child', key: 'id' }, onDelete: 'CASCADE' },
		FK_Study: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Study', key: 'id' }, onDelete: 'CASCADE' },
		DirectRecruitment: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
		Rationale: { type: DataTypes.TEXT, allowNull: false },
		CreatedBy: { type: DataTypes.INTEGER, allowNull: false },
		ExpiresAt: { type: DataTypes.DATE, allowNull: false },
		RevokedBy: { type: DataTypes.INTEGER, allowNull: true },
		RevokedAt: { type: DataTypes.DATE, allowNull: true },
		// Audit pointer only: appointments can be recreated when a schedule is
		// rescheduled, so this is deliberately not a foreign key.
		FK_Appointment_Used: { type: DataTypes.INTEGER, allowNull: true },
		UsedAt: { type: DataTypes.DATE, allowNull: true },
		createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal('CURRENT_TIMESTAMP') },
		updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal('CURRENT_TIMESTAMP') }
	}, {
		sequelize,
		tableName: 'ReengagementException',
		indexes: [{ name: 'idx_reengagement_child_study', fields: ['FK_Child', 'FK_Study'] }]
	});
};
