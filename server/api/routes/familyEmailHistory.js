const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const checkAuth = require("../middleware/check-auth");
const { getRequester } = require("../services/reengagementService");
const { listFamilyEmails, HistoryError } = require("../services/familyEmailHistory");

/**
 * @swagger
 * /api/family-emails/{familyId}:
 *   get:
 *     summary: List recent Gmail messages exchanged between the signed-in user's lab mailbox and a family
 *     tags: [Gmail]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: familyId
 *         required: true
 *         schema:
 *           type: integer
 *       - in: query
 *         name: pageToken
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: "{ account, addresses, messages, nextPageToken }"
 *       409:
 *         description: The lab's Gmail account is not connected
 *       502:
 *         description: Gmail could not be reached
 */
router.get("/:familyId", checkAuth, asyncHandler(async (req, res) => {
  const familyId = Number(req.params.familyId);
  if (!Number.isSafeInteger(familyId) || familyId < 1) {
    return res.status(400).json({ message: "A valid family is required." });
  }
  const user = await getRequester(req.userData.id);
  if (!user) return res.status(403).json({ message: "An active lab member is required." });

  try {
    res.json(await listFamilyEmails({
      labId: user.FK_Lab,
      familyId,
      pageToken: typeof req.query.pageToken === "string" ? req.query.pageToken : null,
    }));
  } catch (error) {
    if (error instanceof HistoryError) return res.status(error.status).json({ message: error.message });
    console.error("Family email history failed:", error.message);
    res.status(502).json({ message: "Couldn't load emails from Gmail. Try again later." });
  }
}));

module.exports = router;
