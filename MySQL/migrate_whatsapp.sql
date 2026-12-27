-- WhatsApp messages to families (see docs/whatsapp-setup.md).
-- Back up the database first. Safe to run more than once on MariaDB 10.3+.
-- Startup creates the new tables from api/models/whatsapp.js and adds the
-- columns with api/utils/smsSchemaPatch.js. Run this manually if the startup
-- patch cannot. WhatsApp shares SmsMessage and SmsConversation with SMS,
-- told apart by the channel column, so senderId must be read with it.

ALTER TABLE `SmsMessage`
  ADD COLUMN IF NOT EXISTS `channel` VARCHAR(12) NOT NULL DEFAULT 'sms',
  ADD COLUMN IF NOT EXISTS `whatsappId` VARCHAR(191) NULL,
  ADD UNIQUE INDEX IF NOT EXISTS `whatsappId` (`whatsappId`);
ALTER TABLE `SmsConversation`
  ADD COLUMN IF NOT EXISTS `channel` VARCHAR(12) NOT NULL DEFAULT 'sms',
  ADD COLUMN IF NOT EXISTS `lastInboundPhoneNumberId` VARCHAR(32) NULL,
  ADD COLUMN IF NOT EXISTS `whatsappUserId` VARCHAR(191) NULL,
  ADD INDEX IF NOT EXISTS `sms_conversation_whatsapp_user` (`whatsappUserId`);

CREATE TABLE IF NOT EXISTS `WhatsAppSender` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `phoneNumberId` VARCHAR(32) NOT NULL,
  `previousPhoneNumberIds` TEXT NULL,
  `wabaId` VARCHAR(32) NOT NULL,
  `phoneNumber` VARCHAR(16) NULL,
  `verifiedName` VARCHAR(160) NULL,
  `displayName` VARCHAR(80) NULL,
  `visitLocation` VARCHAR(160) NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `lastWebhookAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `labId` (`labId`),
  UNIQUE KEY `phoneNumberId` (`phoneNumberId`)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `WhatsAppTemplate` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `type` VARCHAR(24) NOT NULL,
  `templateId` VARCHAR(32) NOT NULL,
  `name` VARCHAR(512) NOT NULL,
  `language` VARCHAR(16) NOT NULL,
  `header` TEXT NULL,
  `body` TEXT NULL,
  `footer` VARCHAR(255) NULL,
  `status` VARCHAR(24) NOT NULL,
  `category` VARCHAR(24) NOT NULL,
  `checkedAt` DATETIME NULL,
  `editedBy` INT NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `whatsapp_template_lab_type` (`labId`, `type`)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE WhatsAppTemplate ADD COLUMN IF NOT EXISTS header TEXT NULL;
