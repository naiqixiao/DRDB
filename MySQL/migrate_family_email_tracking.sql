-- Family email reply tracking (docs/family-email-reply-tracking-plan.md).
-- Back up the database first. Safe to run more than once on MariaDB 10.3+.
-- Startup creates these tables and api/utils/familyEmailSchemaPatch.js adds later
-- columns automatically. Run this manually if the startup patch cannot.

CREATE TABLE IF NOT EXISTS `FamilyEmailSend` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `account` VARCHAR(254) NOT NULL,
  `messageId` VARCHAR(128) NULL,
  `threadId` VARCHAR(128) NULL,
  `recipient` VARCHAR(254) NULL,
  `familyId` INT NULL,
  `scheduleId` INT NULL,
  `appointmentIds` JSON NULL,
  `actorId` INT NULL,
  `reference` VARCHAR(180) NOT NULL,
  `sentReference` VARCHAR(255) NULL,
  `state` VARCHAR(16) NULL DEFAULT 'pending',
  `resolvedBy` INT NULL,
  `initialScanAt` DATETIME NULL,
  `operationKey` VARCHAR(128) NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `family_email_send_reference` (`reference`),
  UNIQUE KEY `family_email_send_operation_key` (`operationKey`),
  UNIQUE KEY `family_email_send_lab_id_account_message_id` (`labId`, `account`, `messageId`),
  KEY `family_email_send_lab_id_account_thread_id` (`labId`, `account`, `threadId`),
  KEY `family_email_send_lab_id_state` (`labId`, `state`)
);

CREATE TABLE IF NOT EXISTS `FamilyEmailReply` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `account` VARCHAR(254) NOT NULL,
  `messageId` VARCHAR(128) NULL,
  `threadId` VARCHAR(128) NULL,
  `sendId` INT NULL,
  `scheduleId` INT NULL,
  `receivedAt` DATETIME NULL,
  `kind` VARCHAR(16) NULL,
  `status` VARCHAR(16) NULL DEFAULT 'new',
  `assigneeId` INT NULL,
  `outcome` VARCHAR(32) NULL,
  `parentId` INT NULL,
  `followUp` TINYINT(1) NOT NULL DEFAULT 0,
  `lastReplyAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `family_email_reply_lab_id_account_message_id` (`labId`, `account`, `messageId`),
  KEY `family_email_reply_lab_id_status` (`labId`, `status`),
  KEY `family_email_reply_lab_id_account_thread_id` (`labId`, `account`, `threadId`)
);

CREATE TABLE IF NOT EXISTS `FamilyEmailMailbox` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `account` VARCHAR(254) NOT NULL,
  `historyId` VARCHAR(64) NULL,
  `lastSuccessAt` DATETIME NULL,
  `syncError` VARCHAR(160) NULL,
  `lease` VARCHAR(36) NULL,
  `leaseUntil` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `family_email_mailbox_lab_id_account` (`labId`, `account`)
);

CREATE TABLE IF NOT EXISTS `FamilyEmailEvent` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `replyId` INT NOT NULL,
  `actorId` INT NULL,
  `action` VARCHAR(24) NULL,
  `outcome` VARCHAR(32) NULL,
  `targetId` INT NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `family_email_event_reply_id` (`replyId`)
);

-- Columns added after the first pilot build.
ALTER TABLE `FamilyEmailSend`
  ADD COLUMN IF NOT EXISTS `sentReference` VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS `resolvedBy` INT NULL,
  ADD INDEX IF NOT EXISTS `family_email_send_lab_id_state` (`labId`, `state`);

ALTER TABLE `FamilyEmailReply`
  ADD COLUMN IF NOT EXISTS `parentId` INT NULL,
  ADD COLUMN IF NOT EXISTS `followUp` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `lastReplyAt` DATETIME NULL,
  ADD INDEX IF NOT EXISTS `family_email_reply_lab_id_account_thread_id` (`labId`, `account`, `threadId`);

ALTER TABLE `FamilyEmailMailbox`
  MODIFY COLUMN `syncError` VARCHAR(160) NULL;

ALTER TABLE `FamilyEmailEvent`
  ADD COLUMN IF NOT EXISTS `targetId` INT NULL;
