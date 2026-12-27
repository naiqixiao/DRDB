-- Text messaging for families (see docs/twilio-sms-plan.md).
-- Back up the database first. Safe to run more than once on MariaDB 10.3+.
-- Startup creates these tables from api/models/sms.js and adds the columns with
-- api/utils/smsSchemaPatch.js. Run this manually if the startup patch cannot.
-- No preference uses the lab default, initially email. Nothing here authorizes a text.

ALTER TABLE `Family`
  ADD COLUMN IF NOT EXISTS `PreferredChannel` VARCHAR(8) NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS `SmsPhoneSource` VARCHAR(12) NOT NULL DEFAULT 'CellPhone',
  ADD COLUMN IF NOT EXISTS `SmsDisabled` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `Study` ADD COLUMN IF NOT EXISTS `TextSummary` TEXT NULL;

CREATE TABLE IF NOT EXISTS `SmsSender` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `phoneNumber` VARCHAR(16) NOT NULL,
  `previousNumbers` TEXT NULL,
  `messagingServiceSid` VARCHAR(64) NULL,
  `displayName` VARCHAR(80) NULL,
  `visitLocation` VARCHAR(160) NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT false,
  `lastSyncAt` DATETIME NULL,
  `syncCursor` DATETIME NULL,
  `syncError` VARCHAR(160) NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `labId` (`labId`),
  UNIQUE KEY `phoneNumber` (`phoneNumber`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `CommunicationPreferenceEvent` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `familyId` INT NOT NULL,
  `originalFamilyId` INT NOT NULL,
  `actorId` INT NULL,
  `source` VARCHAR(24) NOT NULL,
  `previousValue` TEXT NULL,
  `newValue` TEXT NULL,
  `reason` VARCHAR(255) NULL,
  `createdAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `communication_preference_family` (`familyId`)
) DEFAULT CHARSET=utf8mb4;

-- Match the startup upgrade only for installations with the old email default.
SET @legacy_family_email = EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Family' AND COLUMN_NAME = 'PreferredChannel'
    AND TRIM(BOTH CHAR(39) FROM COLUMN_DEFAULT) = 'email'
);
UPDATE Family f SET PreferredChannel = 'default'
WHERE @legacy_family_email AND f.PreferredChannel = 'email' AND NOT EXISTS (
  SELECT 1 FROM CommunicationPreferenceEvent e
  WHERE e.familyId = f.id AND e.newValue LIKE '%"PreferredChannel"%'
);
ALTER TABLE Family ALTER COLUMN PreferredChannel SET DEFAULT 'default';

CREATE TABLE IF NOT EXISTS `SmsOptOut` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `phone` VARCHAR(16) NOT NULL,
  `activePhone` VARCHAR(16) NULL,
  `labId` INT NULL,
  `source` VARCHAR(24) NOT NULL,
  `providerEventId` VARCHAR(64) NULL,
  `blockedAt` DATETIME NOT NULL,
  `blockedBy` INT NULL,
  `clearedAt` DATETIME NULL,
  `clearedBy` INT NULL,
  `evidence` TEXT NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `activePhone` (`activePhone`),
  UNIQUE KEY `providerEventId` (`providerEventId`),
  KEY `sms_opt_out_phone` (`phone`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SmsSenderBlock` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `senderId` INT NOT NULL,
  `phone` VARCHAR(16) NOT NULL,
  `status` VARCHAR(16) NOT NULL,
  `lastEventAt` DATETIME NOT NULL,
  `resumeRequestedAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sms_sender_block_number` (`senderId`, `phone`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SmsConversation` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `senderId` INT NOT NULL,
  `labId` INT NOT NULL,
  `phone` VARCHAR(16) NOT NULL,
  `familyId` INT NULL,
  `scheduleId` INT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'new',
  `assigneeId` INT NULL,
  `outcome` VARCHAR(32) NULL,
  `lastInboundAt` DATETIME NULL,
  `lastOutboundAt` DATETIME NULL,
  `resolvedAt` DATETIME NULL,
  `resolvedBy` INT NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `sms_conversation_number` (`senderId`, `phone`),
  KEY `sms_conversation_queue` (`labId`, `status`),
  KEY `sms_conversation_family` (`familyId`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SmsMessage` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `senderId` INT NOT NULL,
  `labId` INT NOT NULL,
  `conversationId` INT NULL,
  `familyId` INT NULL,
  `scheduleId` INT NULL,
  `appointmentIds` TEXT NULL,
  `bookingGeneration` INT NULL,
  `direction` VARCHAR(4) NOT NULL,
  `type` VARCHAR(24) NOT NULL,
  `body` TEXT NULL,
  `fromNumber` VARCHAR(16) NOT NULL,
  `toNumber` VARCHAR(16) NOT NULL,
  `state` VARCHAR(16) NOT NULL,
  `errorCode` VARCHAR(16) NULL,
  `segments` INT NULL,
  `actorId` INT NULL,
  `overrideReason` VARCHAR(255) NULL,
  `dispatchedAt` DATETIME NULL,
  `acceptedAt` DATETIME NULL,
  `completedAt` DATETIME NULL,
  `providerRedactedAt` DATETIME NULL,
  `twilioSid` VARCHAR(64) NULL,
  `reference` VARCHAR(64) NULL,
  `operationKey` VARCHAR(128) NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `twilioSid` (`twilioSid`),
  UNIQUE KEY `reference` (`reference`),
  UNIQUE KEY `operationKey` (`operationKey`),
  KEY `sms_message_schedule` (`scheduleId`),
  KEY `sms_message_family` (`familyId`),
  KEY `sms_message_conversation` (`conversationId`),
  KEY `sms_message_state` (`labId`, `state`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SmsDeliveryEvent` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `messageId` INT NOT NULL,
  `status` VARCHAR(24) NOT NULL,
  `errorCode` VARCHAR(16) NULL,
  `eventAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `sms_delivery_message` (`messageId`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SmsTemplate` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `type` VARCHAR(24) NOT NULL,
  `body` TEXT NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `editedBy` INT NULL,
  `approvedAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sms_template_lab_type` (`labId`, `type`)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ReminderDelivery` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `scheduleId` INT NOT NULL,
  `bookingGeneration` INT NOT NULL DEFAULT 0,
  `appointmentTime` DATETIME NOT NULL,
  `channel` VARCHAR(16) NULL,
  `state` VARCHAR(16) NOT NULL DEFAULT 'reserved',
  `reservedAt` DATETIME NULL,
  `smsMessageId` INT NULL,
  `emailSendId` INT NULL,
  `fallbackChannel` VARCHAR(16) NULL,
  `fallbackReason` VARCHAR(64) NULL,
  `completedAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `reminder_delivery_booking` (`labId`, `scheduleId`, `bookingGeneration`, `appointmentTime`)
) DEFAULT CHARSET=utf8mb4;
