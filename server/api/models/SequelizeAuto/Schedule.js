/* jshint indent: 1 */

module.exports = function(sequelize, DataTypes) {
	return sequelize.define('Schedule', {
		id: {
			autoIncrement: true,
			type: DataTypes.INTEGER,
			allowNull: false,
			primaryKey: true
		},
		BookedDurationMinutes: { type: DataTypes.INTEGER, allowNull: true },
		AppointmentTime: {
			type: DataTypes.DATE,
			allowNull: true
		},
		Status: {
			type: DataTypes.ENUM('Confirmed','TBD','Rescheduling','Rescheduled','No Show','Cancelled','Rejected','Interested','Left a message'),
			allowNull: false
		},
		Reminded: {
			type: DataTypes.INTEGER,
			allowNull: false,
			defaultValue: 0
		},
		ThankYouEmail: {
			type: DataTypes.INTEGER,
			allowNull: false,
			defaultValue: 0
		},
		Note: {
			type: DataTypes.TEXT,
			allowNull: true
		},
		ScheduledBy: {
			type: DataTypes.INTEGER,
			allowNull: false,
			references: {
				model: {
					tableName: 'Personnel',
				},
				key: 'id'
			}
		},
		FK_Family: {
			type: DataTypes.INTEGER,
			allowNull: false,
			references: {
				model: {
					tableName: 'Family',
				},
				key: 'id'
			}
		},
		eventURL: {
			type: DataTypes.STRING(255),
			allowNull: true
		},
		calendarEventId: {
			type: DataTypes.STRING(255),
			allowNull: true
		},
		createdAt: {
			type: DataTypes.DATE,
			allowNull: false,
			defaultValue: sequelize.literal('CURRENT_TIMESTAMP')
		},
		updatedAt: {
			type: DataTypes.DATE,
			allowNull: false,
			defaultValue: sequelize.literal('CURRENT_TIMESTAMP')
		},
		Completed: {
			type: DataTypes.INTEGER,
			allowNull: false,
			defaultValue: 0
		},
		// Added by api/utils/scheduleSchemaPatch.js on startup.
		ClosedBy: {
			type: DataTypes.ENUM('auto-completion','staff'),
			allowNull: true
		},
		ClosedAt: {
			type: DataTypes.DATE,
			allowNull: true
		},
		StatusBeforeClosure: {
			type: DataTypes.ENUM('Confirmed','TBD','Rescheduling','Rescheduled','No Show','Cancelled','Rejected','Interested','Left a message'),
			allowNull: true
		},
		// Added by api/utils/scheduleSchemaPatch.js on startup.
		DeferredUntil: {
			type: DataTypes.DATEONLY,
			allowNull: true
		},
		DeferredNote: {
			type: DataTypes.TEXT,
			allowNull: true
		},
		FollowUpAttemptedAt: {
			type: DataTypes.DATE,
			allowNull: true
		},
		FollowUpAttemptedBy: {
			type: DataTypes.INTEGER,
			allowNull: true
		},
		AvailabilityPromptedAt: {
			type: DataTypes.DATE,
			allowNull: true
		},
		// Added by api/utils/scheduleSchemaPatch.js on startup. Server-managed: the
		// hooks below set it on real booking transitions and ignore request values.
		BookingGeneration: {
			type: DataTypes.INTEGER,
			allowNull: false,
			defaultValue: 0
		},
		// Set when an appointment is moved to a rescheduled schedule, so this
		// superseded schedule still names its study/child in history views.
		// Added by api/utils/scheduleSchemaPatch.js on startup.
		SnapshotStudyId: { type: DataTypes.INTEGER, allowNull: true },
		SnapshotChildId: { type: DataTypes.INTEGER, allowNull: true }
	}, {
		sequelize,
		tableName: 'Schedule',
		hooks: require('../../utils/bookingGeneration').bookingGenerationHooks(sequelize)
	});
};
