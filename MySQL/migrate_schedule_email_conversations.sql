-- Schedule email conversations (see the schedule email conversations plan).
-- Back up the database first. Safe to run more than once on MariaDB 10.3+.
-- Startup creates these tables and api/utils/scheduleSchemaPatch.js adds the
-- Schedule column automatically. Run this manually if the startup patch cannot.
-- Existing schedules start at generation 0 with no conversations. There is no backfill.

-- Advances only on a real booking transition (see api/utils/bookingGeneration.js).
-- It is server-managed: request bodies cannot set it.
ALTER TABLE `Schedule` ADD COLUMN IF NOT EXISTS `BookingGeneration` INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS `ScheduleEmailThread` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `FK_Schedule` INT NOT NULL,
  `labId` INT NOT NULL,
  -- recruitment | appointment | rescheduling | completion
  `purpose` VARCHAR(16) NOT NULL,
  `bookingGeneration` INT NOT NULL DEFAULT 0,
  `sequence` INT NOT NULL DEFAULT 1,
  `account` VARCHAR(254) NULL,
  `recipients` VARCHAR(512) NOT NULL DEFAULT '',
  `subject` VARCHAR(255) NULL,
  `gmailThreadId` VARCHAR(128) NULL,
  `rootMessageId` VARCHAR(128) NULL,
  `rootReference` VARCHAR(255) NULL,
  -- "<schedule>:<lab>:<generation>:<purpose>" while this is the current conversation, else NULL.
  -- The unique key allows one current conversation per context.
  `currentKey` VARCHAR(128) NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `schedule_email_thread_current_key` (`currentKey`),
  -- Lets a message reference both its conversation and that conversation's schedule.
  UNIQUE KEY `schedule_email_thread_id_schedule` (`id`, `FK_Schedule`),
  KEY `schedule_email_thread_schedule` (`FK_Schedule`, `sequence`),
  CONSTRAINT `schedule_email_thread_schedule_fk` FOREIGN KEY (`FK_Schedule`) REFERENCES `Schedule` (`id`) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS `ScheduleEmailMessage` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `FK_Schedule` INT NOT NULL,
  `threadRowId` INT NOT NULL,
  `labId` INT NOT NULL,
  `account` VARCHAR(254) NULL,
  `emailType` VARCHAR(24) NOT NULL,
  -- out | in
  `direction` VARCHAR(4) NOT NULL DEFAULT 'out',
  -- pending | uncertain | sent | failed
  `state` VARCHAR(16) NOT NULL DEFAULT 'sent',
  `sentAt` DATETIME NULL,
  `subject` TEXT NULL,
  `gmailThreadId` VARCHAR(128) NULL,
  `messageId` VARCHAR(128) NULL,
  `familyEmailSendId` INT NULL,
  `actorId` INT NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `schedule_email_message_lab_account_message` (`labId`, `account`, `messageId`),
  KEY `schedule_email_message_schedule` (`FK_Schedule`, `sentAt`),
  CONSTRAINT `schedule_email_message_thread_fk` FOREIGN KEY (`threadRowId`, `FK_Schedule`)
    REFERENCES `ScheduleEmailThread` (`id`, `FK_Schedule`) ON DELETE CASCADE
);

-- Upgrade tables created by an earlier sync as well as new installations.
ALTER TABLE ScheduleEmailMessage
  ADD COLUMN IF NOT EXISTS subject TEXT NULL,
  ADD COLUMN IF NOT EXISTS gmailThreadId VARCHAR(128) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS schedule_email_thread_id_schedule ON ScheduleEmailThread (id, FK_Schedule);

SET @ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND LOWER(TABLE_NAME) = 'scheduleemailthread' AND CONSTRAINT_NAME = 'schedule_email_thread_schedule_fk'
), 'SELECT 1', 'ALTER TABLE ScheduleEmailThread ADD CONSTRAINT schedule_email_thread_schedule_fk FOREIGN KEY (FK_Schedule) REFERENCES Schedule (id) ON DELETE CASCADE');
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

SET @ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND LOWER(TABLE_NAME) = 'scheduleemailmessage' AND CONSTRAINT_NAME = 'schedule_email_message_thread_fk'
), 'SELECT 1', 'ALTER TABLE ScheduleEmailMessage ADD CONSTRAINT schedule_email_message_thread_fk FOREIGN KEY (threadRowId, FK_Schedule) REFERENCES ScheduleEmailThread (id, FK_Schedule) ON DELETE CASCADE');
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

-- Conversation reservation and continuation (PR 2).
ALTER TABLE ScheduleEmailThread
  ADD COLUMN IF NOT EXISTS state VARCHAR(16) NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS pendingKey VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS pendingReference VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS leaseUntil DATETIME NULL,
  ADD COLUMN IF NOT EXISTS flag VARCHAR(24) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS schedule_email_thread_pending_key ON ScheduleEmailThread (pendingKey);

ALTER TABLE ScheduleEmailMessage
  ADD COLUMN IF NOT EXISTS operationKey VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS reference VARCHAR(255) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS schedule_email_operation ON ScheduleEmailMessage (operationKey);
