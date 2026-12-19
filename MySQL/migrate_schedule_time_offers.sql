-- Offer times with Google Forms (docs/google-forms-time-slot-offers-plan.md).
-- Back up the database first. Safe to run more than once on MariaDB 10.3+.
-- Startup creates these tables automatically. Run this manually if it cannot.

CREATE TABLE IF NOT EXISTS `ScheduleTimeOffer` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `FK_Schedule` INT NOT NULL,
  `labId` INT NOT NULL,
  `ActiveScheduleId` INT NULL,
  `ReservationKey` INT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'creating',
  `formId` VARCHAR(128) NULL,
  `responderUrl` VARCHAR(512) NULL,
  `editUrl` VARCHAR(512) NULL,
  `choiceQuestionId` VARCHAR(64) NULL,
  `preferredQuestionId` VARCHAR(64) NULL,
  `dateQuestionId` VARCHAR(64) NULL,
  `fromQuestionId` VARCHAR(64) NULL,
  `toQuestionId` VARCHAR(64) NULL,
  `holdState` VARCHAR(16) NULL DEFAULT 'none',
  `holdCalendarId` VARCHAR(255) NULL,
  `holdError` VARCHAR(255) NULL,
  `prefillEntry` VARCHAR(64) NULL,
  `links` JSON NULL,
  `formState` VARCHAR(16) NOT NULL DEFAULT 'open',
  `createdBy` INT NOT NULL,
  `recruiterId` INT NULL,
  `durationMinutes` INT NOT NULL DEFAULT 60,
  `testingRoomId` INT NULL,
  `online` TINYINT(1) NOT NULL DEFAULT 0,
  `timeZone` VARCHAR(64) NOT NULL,
  `expiresAt` DATETIME NOT NULL,
  `requestId` VARCHAR(64) NULL,
  `responseId` VARCHAR(128) NULL,
  `selectedSlotId` INT NULL,
  `preferredText` TEXT NULL,
  `familyNote` MEDIUMTEXT NULL,
  `respondedAt` DATETIME NULL,
  `reactivated` TINYINT(1) NOT NULL DEFAULT 0,
  `reactivationBlocked` VARCHAR(255) NULL,
  `notifyRecipientId` INT NULL,
  `emailState` VARCHAR(16) NOT NULL DEFAULT 'none',
  `emailAttempts` INT NOT NULL DEFAULT 0,
  `badgeSeenAt` DATETIME NULL,
  `closedAt` DATETIME NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `ActiveScheduleId` (`ActiveScheduleId`),
  UNIQUE KEY `ReservationKey` (`ReservationKey`),
  UNIQUE KEY `offer_lab_request` (`labId`, `requestId`),
  UNIQUE KEY `offer_form_response` (`formId`, `responseId`),
  KEY `schedule_time_offer_f_k__schedule` (`FK_Schedule`),
  KEY `schedule_time_offer_lab_id_form_state` (`labId`, `formState`),
  KEY `schedule_time_offer_notify_recipient_id_status` (`notifyRecipientId`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ScheduleTimeOfferSlot` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `offerId` INT NOT NULL,
  `startAt` DATETIME NOT NULL,
  `endAt` DATETIME NOT NULL,
  `timeZone` VARCHAR(64) NOT NULL,
  `label` VARCHAR(255) NOT NULL,
  `calendarEventId` VARCHAR(255) NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `schedule_time_offer_slot_offer_id` (`offerId`),
  CONSTRAINT `schedule_time_offer_slot_offer` FOREIGN KEY (`offerId`)
    REFERENCES `ScheduleTimeOffer` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ScheduleTimeOfferBookingCheck` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `labId` INT NOT NULL,
  `offerId` INT NOT NULL,
  `slotId` INT NOT NULL,
  `testingRoomId` INT NULL,
  `slotStartAt` DATETIME NOT NULL,
  `firstKnownState` VARCHAR(16) NULL,
  `everTaken` TINYINT(1) NULL,
  `state` VARCHAR(16) NOT NULL,
  `createdAt` DATETIME NOT NULL,
  `updatedAt` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `offer_booking_check_slot` (`offerId`, `slotId`),
  KEY `schedule_time_offer_booking_check_lab_id_updated_at` (`labId`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Existing installs (MariaDB). Nullable columns preserve historical records.
ALTER TABLE `ScheduleTimeOfferBookingCheck`
  ADD COLUMN IF NOT EXISTS `firstKnownState` VARCHAR(16) NULL,
  ADD COLUMN IF NOT EXISTS `everTaken` TINYINT(1) NULL,
  ADD INDEX IF NOT EXISTS `schedule_time_offer_booking_check_lab_id_updated_at` (`labId`, `updatedAt`);
ALTER TABLE `Schedule` ADD COLUMN IF NOT EXISTS `BookedDurationMinutes` INT NULL;
ALTER TABLE `ScheduleTimeOffer`
  ADD COLUMN IF NOT EXISTS `requestId` VARCHAR(64) NULL,
  ADD UNIQUE INDEX IF NOT EXISTS `offer_lab_request` (`labId`, `requestId`),
  ADD UNIQUE INDEX IF NOT EXISTS `offer_form_response` (`formId`, `responseId`),
  DROP INDEX IF EXISTS `responseId`;
-- Date and time-range questions, and tentative room-calendar holds.
ALTER TABLE `ScheduleTimeOffer`
  ADD COLUMN IF NOT EXISTS `familyNote` MEDIUMTEXT NULL,
  ADD COLUMN IF NOT EXISTS `dateQuestionId` VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS `fromQuestionId` VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS `toQuestionId` VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS `holdState` VARCHAR(16) NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS `holdCalendarId` VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS `holdError` VARCHAR(255) NULL;
ALTER TABLE `ScheduleTimeOfferSlot` ADD COLUMN IF NOT EXISTS `calendarEventId` VARCHAR(255) NULL;
