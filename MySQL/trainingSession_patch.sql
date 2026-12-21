-- Existing installations can apply this before startup. Startup also syncs this schema.
CREATE TABLE IF NOT EXISTS TrainingSession (
  id INT AUTO_INCREMENT PRIMARY KEY,
  FK_Personnel INT NULL UNIQUE,
  FK_Lab INT NOT NULL,
  level ENUM('basic','full') NOT NULL,
  status ENUM('provisioning','active','paused','tearing_down','failed','closed') NOT NULL,
  operationId CHAR(36) NOT NULL,
  googleAccountId VARCHAR(255),
  simulatedEmail VARCHAR(255),
  emailVerifiedAt DATETIME,
  scenarioVersion INT NOT NULL,
  progress JSON NOT NULL,
  lastActivityAt DATETIME NOT NULL,
  expiresAt DATETIME NOT NULL,
  lastError VARCHAR(255),
  createdAt DATETIME NOT NULL,
  updatedAt DATETIME NOT NULL,
  UNIQUE KEY training_session_operation_id (operationId),
  KEY training_session_status_expires_at (status, expiresAt),
  FOREIGN KEY (FK_Personnel) REFERENCES Personnel(id) ON DELETE RESTRICT,
  FOREIGN KEY (FK_Lab) REFERENCES Lab(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

SET @training_patch = IF(EXISTS (
  SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'Family' AND column_name = 'TrainingSessionId'
), 'SELECT 1', 'ALTER TABLE Family ADD COLUMN TrainingSessionId INT NULL,
  ADD FOREIGN KEY (TrainingSessionId) REFERENCES TrainingSession(id) ON DELETE RESTRICT');
PREPARE training_statement FROM @training_patch;
EXECUTE training_statement;
DEALLOCATE PREPARE training_statement;

CREATE TABLE IF NOT EXISTS TrainingResult (
  sessionId INT PRIMARY KEY,
  FK_Personnel INT NOT NULL,
  FK_Lab INT NOT NULL,
  level ENUM('basic','full') NOT NULL,
  hasStudy TINYINT(1) NOT NULL,
  milestones JSON NOT NULL,
  lastActivityAt DATETIME NOT NULL,
  endedAt DATETIME NOT NULL,
  KEY training_result_fk_lab_fk_personnel_session_id (FK_Lab, FK_Personnel, sessionId),
  FOREIGN KEY (FK_Personnel) REFERENCES Personnel(id) ON DELETE CASCADE,
  FOREIGN KEY (FK_Lab) REFERENCES Lab(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS TrainingVerification (
  FK_Personnel INT NOT NULL,
  purpose VARCHAR(16) NOT NULL,
  payload JSON NOT NULL,
  expiresAt DATETIME NOT NULL,
  PRIMARY KEY (FK_Personnel, purpose),
  KEY training_verification_expires_at (expiresAt),
  FOREIGN KEY (FK_Personnel) REFERENCES Personnel(id) ON DELETE CASCADE
) ENGINE=InnoDB;
