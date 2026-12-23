const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const { body } = require("express-validator");
const validate = require("../middleware/validate");
const oAuth2 = require("../middleware/oAuth");

const GmailController = require("../controllers/gmail");

/**
 * @swagger
 * /api/gmail/send:
 *   post:
 *     summary: Send an email via the lab's Gmail account
 *     tags: [Gmail]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - to
 *               - from
 *               - subject
 *               - body
 *             properties:
 *               to:
 *                 type: string
 *               from:
 *                 type: string
 *               cc:
 *                 type: string
 *               bcc:
 *                 type: string
 *               subject:
 *                 type: string
 *               body:
 *                 type: string
 *                 description: HTML body content
 *               labelNames:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Email sent
 *       500:
 *         description: Server error
 */
const labValidation = () => body("lab").isInt({ min: 1 }).withMessage("A valid lab is required.").toInt();
const reminderValidation = () => [
  labValidation(),
  body("type").isIn(require("../services/reminderPreviewService").REMINDER_SAMPLES.map(sample => sample.id)).withMessage("Choose a reminder type."),
  body("studyId").optional({ nullable: true }).isInt({ min: 1 }).toInt(),
  body("openingScenario").optional({ nullable: true }).isIn(["auto", "firstVisit", "birthday", "longAbsence", "loyal", "studentNew"]),
];
router.post("/reminder-test-options", checkAuth, [labValidation()], validate, GmailController.authorizeTest, GmailController.reminderTestOptions);
router.post("/reminder-preview", checkAuth, reminderValidation(), validate, GmailController.authorizeTest, GmailController.previewReminderTest);
router.post("/send-reminder-test", checkAuth, [
  ...reminderValidation(),
  body("to").isString().bail().trim().isEmail().isLength({ max: 254 }).withMessage("Enter one valid recipient email address."),
], validate, GmailController.authorizeTest, GmailController.sendReminderTest);

router.post("/send-test", checkAuth, [
  body("lab").isInt({ min: 1 }).withMessage("A valid lab is required.").toInt(),
  body("to").isString().bail().trim().isEmail().withMessage("Enter one valid recipient email address.").isLength({ max: 254 }),
  body("subject").isString().bail().trim().isLength({ min: 1, max: 200 }).withMessage("A test subject is required (up to 200 characters)."),
  body("body").isString().bail().isLength({ min: 1, max: 50000 }).withMessage("A test message is required (up to 50,000 characters)."),
], validate, GmailController.authorizeTest, GmailController.sendTest);
router.post("/template-preview", checkAuth, [labValidation()], validate, GmailController.authorizeTest, GmailController.previewTemplate);
router.post("/preview", checkAuth, GmailController.preview);
router.post("/invitation-opening", checkAuth, [labValidation()], validate, GmailController.invitationOpening);
router.post("/conversation", checkAuth, GmailController.conversation);
router.post("/send", checkAuth, [
  labValidation(),
  body("timeOfferId").optional().isInt({ min: 1 }).toInt(),
  body("appointmentIds").optional().isArray({ min: 1, max: 100 }),
  body("appointmentIds.*").isInt({ min: 1 }).toInt(),
], validate, GmailController.authorizeTest, oAuth2.withFailureStatus(502), GmailController.send);

module.exports = router;