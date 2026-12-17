-- Last login timestamp, read by the nightly "Auto Retire Personnel" job.
-- The backend adds this column automatically on startup; run this only if that fails
-- (for example, the database user lacks ALTER permission).
-- Existing accounts stay NULL and are exempt until their owner logs in once.
ALTER TABLE `Personnel` ADD COLUMN `LastLogin` DATETIME NULL;
