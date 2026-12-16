-- Manual fallback for api/utils/scheduleSchemaPatch.js (startup patch adds these
-- automatically).
-- "Unavailable now, available later" commitments recorded on the schedule.

ALTER TABLE `Schedule`
  ADD COLUMN `DeferredUntil` DATE NULL DEFAULT NULL,
  ADD COLUMN `DeferredNote` TEXT NULL,
  ADD COLUMN `AvailabilityPromptedAt` DATETIME NULL,
  ADD COLUMN `FollowUpAttemptedAt` DATETIME NULL,
  ADD COLUMN `FollowUpAttemptedBy` INT NULL;
