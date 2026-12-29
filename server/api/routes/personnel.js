const manage = require("../middleware/labManagement");
const admin = require("../middleware/admin");
const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");

const PersonnelController = require("../controllers/personnel");
const ActivityReportController = require("../controllers/activityReport");

/**
 * @swagger
 * /api/personnel/activity-report:
 *   get:
 *     summary: Preview weekly aggregate E1 and E2 assignments for the requester's lab
 *     tags: [Personnel]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: week_start
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Monday of a completed week in the lab's configured timezone
 *     responses:
 *       200:
 *         description: Database-derived aggregate counts and current active personnel
 *       400:
 *         description: Invalid or incomplete reporting week
 *       403:
 *         description: Active lab leadership access required
 */
router.get('/activity-report', checkAuth, ActivityReportController.weekly);

/**
 * @swagger
 * /api/personnel/add:
 *   post:
 *     summary: Create a new personnel record
 *     tags: [Personnel]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Personnel created
 */
router.post("/add", checkAuth, admin, PersonnelController.create);

/**
 * @swagger
 * /api/personnel:
 *   get:
 *     summary: Search for personnel
 *     tags: [Personnel]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: A list of personnel
 */
router.get("/", checkAuth, PersonnelController.search);

/**
 * @swagger
 * /api/personnel/stats:
 *   get:
 *     summary: Get all-time performance stats for a lab member
 *     tags: [Personnel]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Personnel stats returned
 */
router.get("/stats", checkAuth, PersonnelController.getStats);

router.get("/:id/history", checkAuth, PersonnelController.getHistory);
router.post("/:id/history", checkAuth, manage("member"), PersonnelController.createHistory);
router.patch("/:id/history/:entryId", checkAuth, manage("member"), PersonnelController.updateHistory);
router.delete("/:id/history/:entryId", checkAuth, manage("member"), PersonnelController.deleteHistory);

/**
 * @swagger
 * /api/personnel:
 *   post:
 *     summary: Update a personnel record
 *     tags: [Personnel]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - id
 *             properties:
 *               id:
 *                 type: integer
 *     responses:
 *       200:
 *         description: Personnel updated
 */
router.post("/", checkAuth, manage("member"), PersonnelController.update);

/**
 * @swagger
 * /api/personnel:
 *   delete:
 *     summary: Delete (retire) a personnel record
 *     tags: [Personnel]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Personnel retired
 */
router.delete("/", checkAuth, manage("member"), PersonnelController.delete);

module.exports = router;
