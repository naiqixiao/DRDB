-- Snapshot of the study/child of an appointment when it is moved to a
-- rescheduled schedule, so the superseded schedule still names its study
-- in history views. The backend also adds these columns on startup if they
-- are missing; apply this file manually only if the startup patch fails.
ALTER TABLE Schedule ADD COLUMN SnapshotStudyId INT NULL;
ALTER TABLE Schedule ADD COLUMN SnapshotChildId INT NULL;
