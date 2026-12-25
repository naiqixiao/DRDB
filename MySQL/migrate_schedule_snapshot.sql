-- Snapshot of the study/child of an appointment when it is moved to a
-- rescheduled schedule, so the superseded schedule still names its study
-- in history views. The backend also adds these columns on startup if they
-- are missing; apply this file manually only if the startup patch fails.

-- Check each column independently so a partial migration can be resumed.
-- Use prepared statements for MySQL and MariaDB compatibility.
SET @drdb_snapshot_sql = IF(EXISTS (
  SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'Schedule'
    AND (@@lower_case_table_names <> 0 OR CAST(TABLE_NAME AS BINARY) = 'Schedule')
    AND COLUMN_NAME = 'SnapshotStudyId'
), 'SELECT 1', 'ALTER TABLE `Schedule` ADD COLUMN `SnapshotStudyId` INT NULL');
PREPARE drdb_snapshot_stmt FROM @drdb_snapshot_sql;
EXECUTE drdb_snapshot_stmt;
DEALLOCATE PREPARE drdb_snapshot_stmt;

SET @drdb_snapshot_sql = IF(EXISTS (
  SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'Schedule'
    AND (@@lower_case_table_names <> 0 OR CAST(TABLE_NAME AS BINARY) = 'Schedule')
    AND COLUMN_NAME = 'SnapshotChildId'
), 'SELECT 1', 'ALTER TABLE `Schedule` ADD COLUMN `SnapshotChildId` INT NULL');
PREPARE drdb_snapshot_stmt FROM @drdb_snapshot_sql;
EXECUTE drdb_snapshot_stmt;
DEALLOCATE PREPARE drdb_snapshot_stmt;
SET @drdb_snapshot_sql = NULL;
