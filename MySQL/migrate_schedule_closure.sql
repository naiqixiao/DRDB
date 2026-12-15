-- Records how a schedule was closed (automatic inactivity vs. staff), so an
-- automatic closure is not mistaken for a family declining.
-- The backend adds these columns automatically on startup; run this only if that fails
-- (for example, the database user lacks ALTER permission).
ALTER TABLE `Schedule`
  ADD COLUMN `ClosedBy` ENUM('auto-completion','staff') NULL,
  ADD COLUMN `ClosedAt` DATETIME NULL,
  ADD COLUMN `StatusBeforeClosure` ENUM('Confirmed','TBD','Rescheduling','Rescheduled','No Show','Cancelled','Rejected','Interested','Left a message') NULL;
