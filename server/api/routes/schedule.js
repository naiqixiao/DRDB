const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const oAuth2 = require("../middleware/oAuth");

const ScheduleController = require("../controllers/schedule");
const AutoCompletionController = require("../controllers/autoCompletion");


/**
 * @swagger
 * /api/schedule/add:
 *   post:
 *     summary: Create a new schedule (book a family for a study)
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - FK_Family
 *             properties:
 *               FK_Family:
 *                 type: integer
 *               AppointmentTime:
 *                 type: string
 *                 format: date-time
 *               Status:
 *                 type: string
 *                 enum: [TBD, Confirmed, Rescheduling, No Show, Cancelled, Rejected]
 *     responses:
 *       200:
 *         description: Schedule created
 *       401:
 *         description: Authentication failed
 */
router.post("/add", checkAuth, ScheduleController.create);

/**
 * @swagger
 * /api/schedule:
 *   get:
 *     summary: Search for schedules
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: id
 *         schema:
 *           type: integer
 *       - in: query
 *         name: FK_Family
 *         schema:
 *           type: integer
 *       - in: query
 *         name: Status
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: A list of schedules
 *       401:
 *         description: Authentication failed
 */
router.get("/", checkAuth, ScheduleController.search);

/**
 * @swagger
 * /api/schedule/followups:
 *   get:
 *     summary: Search for schedules needing follow-up
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Schedules needing follow-up
 */
router.get("/followups", checkAuth, ScheduleController.searchFollowUps);

/**
 * @swagger
 * /api/schedule/today:
 *   get:
 *     summary: Get today's scheduled appointments
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Today's schedules
 */
router.get("/today", checkAuth, ScheduleController.today);

/**
 * @swagger
 * /api/schedule/tomorrow:
 *   get:
 *     summary: Get tomorrow's scheduled appointments
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Tomorrow's schedules
 */
router.get("/tomorrow", checkAuth, ScheduleController.tomorrow);

/**
 * @swagger
 * /api/schedule/week:
 *   get:
 *     summary: Get this week's scheduled appointments
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: This week's schedules
 */
router.get("/week", checkAuth, ScheduleController.week);

/**
 * @swagger
 * /api/schedule/upcoming:
 *   get:
 *     summary: Get the next N upcoming confirmed appointments
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 3
 *     responses:
 *       200:
 *         description: Upcoming schedules
 */
router.get("/upcoming", checkAuth, ScheduleController.upcoming);

/**
 * @swagger
 * /api/schedule/parkingBoard:
 *   get:
 *     summary: Public list of confirmed in-person visits for the next 7 days (login page parking board)
 *     description: Available when login display is enabled. Caregiver names are masked to first name + last initial; only study, lab, and staff names and phone numbers are returned. Signed-in staff also get staff emails, from /parkingBoard/staff. Labs named in PARKING_EXCLUDED_LABS are flagged countsForParking=false.
 *     tags: [Schedule]
 *     responses:
 *       200:
 *         description: "{ timeZone, labs: [{ id, name, countsForParking }], visits: [{ id, time, caregiver, studies: [{ studyName, studyType, labId, lab, lead, experimenter }] }] }"
 */
router.get("/parkingSettings", ScheduleController.parkingSettings);
router.get("/parkingBoard/staff", checkAuth, ScheduleController.parkingBoard);
router.get("/parkingBoard", ScheduleController.parkingBoard);

/**
 * @swagger
 * /api/schedule/emails:
 *   get:
 *     summary: Email history of one schedule, grouped into conversations
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *       - in: query
 *         name: lab
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Conversations and a chronological message list
 *       403:
 *         description: The schedule belongs to another lab
 */
router.get("/emails", checkAuth, ScheduleController.emailHistory);

/**
 * @swagger
 * /api/schedule:
 *   post:
 *     summary: Update an existing schedule
 *     tags: [Schedule]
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
 *               Status:
 *                 type: string
 *               AppointmentTime:
 *                 type: string
 *                 format: date-time
 *     responses:
 *       200:
 *         description: Schedule updated
 *       500:
 *         description: Server error
 */
router.post("/", checkAuth, oAuth2, ScheduleController.update);

/**
 * @swagger
 * /api/schedule/remind:
 *   post:
 *     summary: Send a reminder email to a family about their appointment
 *     tags: [Schedule]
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
 *                 description: Schedule ID
 *     responses:
 *       200:
 *         description: Reminder sent
 */
router.post("/remind", checkAuth, oAuth2, ScheduleController.remind);

/**
 * @swagger
 * /api/schedule/tyEmail:
 *   post:
 *     summary: Send a thank-you email to a family after study completion
 *     tags: [Schedule]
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
 *                 description: Schedule ID
 *     responses:
 *       200:
 *         description: Thank-you email sent
 */
router.post("/tyEmail", checkAuth, oAuth2, ScheduleController.tyEmail);

/**
 * @swagger
 * /api/schedule/complete:
 *   post:
 *     summary: Mark a schedule as completed
 *     tags: [Schedule]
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
 *         description: Schedule marked as complete
 */
router.post("/complete", checkAuth, oAuth2, ScheduleController.complete);

/**
 * @swagger
 * /api/schedule/defer:
 *   post:
 *     summary: Defer follow-up, remove a deferral, or record a follow-up attempt
 *     description: Active deferrals are exempt from inactivity auto-close until resolved.
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id, DeferredUntil]
 *             properties:
 *               id: { type: integer }
 *               DeferredUntil: { type: string, format: date, nullable: true }
 *               DeferredNote: { type: string, nullable: true }
 *               Attempted: { type: boolean }
 *               ExpectedDeferredUntil: { type: string, format: date, nullable: true }
 *               ExpectedDeferredNote: { type: string, nullable: true }
 *     responses:
 *       200:
 *         description: Deferral saved
 *       403:
 *         description: Active lab membership required
 *       404:
 *         description: Schedule not found in the requesting lab
 *       409:
 *         description: Schedule is no longer open for deferral
 */
router.post("/defer", checkAuth, ScheduleController.defer);
/**
 * @swagger
 * /api/schedule/deferred-follow-ups:
 *   get:
 *     summary: List open deferred follow-ups for a study in the requesting lab
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: study
 *         in: query
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Deferred follow-ups ordered by date
 */
router.get("/deferred-follow-ups", checkAuth, ScheduleController.deferredFollowUps);

/**
 * @swagger
 * /api/schedule/staleBacklog:
 *   get:
 *     summary: Read-only count of open schedules older than a threshold (P2 reporting)
 *     tags: [Schedule]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: maxAgeDays
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Grouped backlog counts }
 *       401: { description: Authentication failed }
 *       403: { description: Active lab membership required }
 */
router.get("/staleBacklog", checkAuth, AutoCompletionController.staleBacklog);

/**
 * @swagger
 * /api/schedule:
 *   delete:
 *     summary: Delete a schedule and its calendar events
 *     tags: [Schedule]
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
 *         description: Schedule deleted
 */
router.delete("/", checkAuth, oAuth2, ScheduleController.delete);

/**
 * @swagger
 * /api/schedule/special:
 *   post:
 *     summary: Special schedule operations
 *     tags: [Schedule]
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
 *         description: Operation completed
 */
router.post("/special", checkAuth, ScheduleController.special);

module.exports = router;