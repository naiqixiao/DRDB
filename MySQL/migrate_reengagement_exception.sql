-- Re-engagement exceptions: permission to recruit a child again for a study
-- they already had an appointment for. See docs/family-reengagement-plan.md.
-- The backend creates this table automatically on startup; run this only if that fails
-- (for example, the database user lacks CREATE permission).
CREATE TABLE IF NOT EXISTS `ReengagementException` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `FK_Child` INT NOT NULL,
  `FK_Study` INT NOT NULL,
  `Rationale` TEXT NOT NULL,
  `DirectRecruitment` TINYINT(1) NOT NULL DEFAULT 0,
  `CreatedBy` INT NOT NULL,
  `ExpiresAt` DATETIME NOT NULL,
  `RevokedBy` INT NULL,
  `RevokedAt` DATETIME NULL,
  `FK_Appointment_Used` INT NULL,
  `UsedAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_reengagement_child_study` (`FK_Child`, `FK_Study`),
  CONSTRAINT `fk_reengagement_child` FOREIGN KEY (`FK_Child`) REFERENCES `Child` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_reengagement_study` FOREIGN KEY (`FK_Study`) REFERENCES `Study` (`id`) ON DELETE CASCADE
);
