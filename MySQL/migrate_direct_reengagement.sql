-- Upgrade an existing ReengagementException table. Existing approvals are preserved.
ALTER TABLE `ReengagementException`
  ADD COLUMN `DirectRecruitment` TINYINT(1) NOT NULL DEFAULT 0;
