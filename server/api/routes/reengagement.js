const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");

const ReengagementController = require("../controllers/reengagement");

/**
 * @swagger
 * /api/reengagement/candidates:
 *   get:
 *     summary: Children who had an earlier appointment for a study, with outcome, remaining blockers and any active exception
 *     tags: [Re-engagement]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: study, required: true, schema: { type: integer } }
 *       - { in: query, name: outcome, schema: { type: string, enum: [no-response, declined, unknown, other] } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *       - { in: query, name: offset, schema: { type: integer } }
 *     responses:
 *       200: { description: Candidates returned }
 *       403: { description: Not an active lab member }
 *       404: { description: Study not found in the requester's lab }
 */
router.get("/candidates", checkAuth, ReengagementController.candidates);

/**
 * @swagger
 * /api/reengagement:
 *   get:
 *     summary: Re-engagement exceptions (active and past) for a family's children
 *     tags: [Re-engagement]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: family, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Exceptions returned }
 *   post:
 *     summary: Allow re-engagement of one child for one study (Admin, PI or Lab manager). Sends no message.
 *     tags: [Re-engagement]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201: { description: Exception created }
 *       409: { description: The child is no longer eligible for the study (reasons in the message) }
 *       200: { description: An active exception already existed and is returned }
 *       400: { description: Invalid input, or the child has no earlier appointment for the study }
 *       403: { description: Requester cannot approve }
 */
router.get("/", checkAuth, ReengagementController.listForFamily);
router.post("/", checkAuth, ReengagementController.create);

/**
 * @swagger
 * /api/reengagement/{id}:
 *   delete:
 *     summary: Revoke an unused exception (any active member of the study's lab)
 *     tags: [Re-engagement]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Exception revoked }
 *       409: { description: Already used }
 */
router.delete("/:id", checkAuth, ReengagementController.revoke);

module.exports = router;
