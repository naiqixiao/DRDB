const manage = require("../middleware/labManagement");
const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const oAuth2 = require("../middleware/oAuth");

const CalController = require("../controllers/calendar");

router.post("/appointments/:id", checkAuth, CalController.loadSyncAppointment,
  oAuth2.withFailureStatus(424), CalController.syncAppointment);

/**
 * @swagger
 * /api/cal:
 *   post:
 *     summary: Create a Google Calendar event
 *     tags: [Calendar]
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
 *         description: Calendar event created
 *       500:
 *         description: Server error
 */
router.post("/", checkAuth, oAuth2, CalController.create);

/**
 * @swagger
 * /api/cal:
 *   patch:
 *     summary: Update a Google Calendar event
 *     tags: [Calendar]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - eventId
 *             properties:
 *               eventId:
 *                 type: string
 *               calendarId:
 *                 type: string
 *     responses:
 *       200:
 *         description: Calendar event updated
 *       500:
 *         description: Server error
 */
router.patch("/", checkAuth, oAuth2, CalController.update);

/**
 * @swagger
 * /api/cal:
 *   delete:
 *     summary: Delete a Google Calendar event
 *     tags: [Calendar]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: calendarId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Calendar event deleted
 *       500:
 *         description: Server error
 */
router.delete("/", checkAuth, oAuth2, CalController.delete);

/**
 * @swagger
 * /api/cal/createSecondaryCalendar:
 *   post:
 *     summary: Create a secondary Google Calendar for a lab
 *     tags: [Calendar]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Secondary calendar created
 */
router.post('/createSecondaryCalendar', checkAuth, manage("google"), oAuth2, CalController.createSecondaryCalendar);

module.exports = router;