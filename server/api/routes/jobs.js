const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");

const ai = require("../controllers/aiSettings");
router.get("/ai-settings", checkAuth, ai.admin, ai.read);
router.put("/ai-settings", checkAuth, ai.admin, ai.save);
router.post("/ai-settings/test", checkAuth, ai.admin, ai.test);

const dbSettings = require("../controllers/dbSettings");
router.get("/db-settings", checkAuth, dbSettings.admin, dbSettings.read);
router.put("/db-settings", checkAuth, dbSettings.admin, dbSettings.save);
router.post("/db-settings/test", checkAuth, dbSettings.admin, dbSettings.test);

const JobsController = require("../controllers/jobs");

router.put('/holiday-mode', checkAuth, JobsController.updateHolidayMode);
router.put('/email-openings', checkAuth, JobsController.updateEmailOpenings);
router.get('/activity-report', checkAuth, JobsController.getActivityReportSettings);
router.put('/activity-report', checkAuth, JobsController.updateActivityReportSettings);

/**
 * @swagger
 * /api/jobs/scheduled:
 *   get:
 *     summary: Get all configured backend scheduled jobs
 *     tags: [Automation]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Scheduled jobs returned
 *       403:
 *         description: Access denied for current user role
 */
router.get("/scheduled", checkAuth, JobsController.getScheduledJobs);

/**
 * @swagger
 * /api/jobs/scheduled/{jobId}:
 *   put:
 *     summary: Update an editable scheduled job (cron or enabled state)
 *     tags: [Automation]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               cron:
 *                 type: string
 *                 example: "0 18 * * *"
 *               enabled:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Scheduled job updated
 *       400:
 *         description: Validation error
 *       403:
 *         description: Access denied for current user role
 *       404:
 *         description: Scheduled job not found
 */
router.put("/scheduled/:jobId", checkAuth, JobsController.updateScheduledJob);

module.exports = router;
