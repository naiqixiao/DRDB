-- Read-only inventory after trainingSession_patch.sql. No family details.
-- Keep these records excluded from production. Do not clear the markers.
SELECT TrainingSet, TrainingSessionId IS NOT NULL AS session_linked, COUNT(*) AS families
FROM Family WHERE TrainingSet = 1 OR TrainingSessionId IS NOT NULL
GROUP BY TrainingSet, TrainingSessionId IS NOT NULL;

-- The maintenance job should release all version 1 owners. Session rows
-- remain as foreign key targets for previously registered families.
SELECT s.id, s.FK_Lab, s.status, s.FK_Personnel IS NOT NULL AS owner_bound,
       COUNT(f.id) AS linked_families
FROM TrainingSession s LEFT JOIN Family f ON f.TrainingSessionId = s.id
WHERE s.scenarioVersion = 1
GROUP BY s.id, s.FK_Lab, s.status, s.FK_Personnel IS NOT NULL;
