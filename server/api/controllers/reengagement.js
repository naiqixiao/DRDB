const { familyScope } = require("../utils/trainingScope");
const asyncHandler = require("express-async-handler");
const log = require("./log");
const model = require("../models/DRDB");
const reengagement = require("../services/reengagementService");

async function logDecision(type, requester, exception) {
  try {
    const lab = await model.lab.findByPk(requester.FK_Lab, { attributes: ["LabName"] });
    const labName = (lab?.LabName || "").replace(/[\\/]/g, "_");
    await log.createLog(type, { Name: requester.Name, Email: requester.Email, LabName: labName },
      `child ${exception.FK_Child}, study ${exception.FK_Study}, re-engagement record ${exception.id}`);
  } catch (error) {
    // The committed record already holds the authenticated actor and timestamp.
    console.error("Could not write the re-engagement activity log:", error.message);
  }
}

async function requireRequester(req, res) {
  const requester = await reengagement.getRequester(req.userData?.id);
  if (!requester) {
    res.status(403).json({ message: "An active lab member is required." });
    return null;
  }
  return requester;
}

// GET /api/reengagement/candidates?study=&outcome=&limit=&offset=
exports.candidates = asyncHandler(async (req, res) => {
  const requester = await requireRequester(req, res);
  if (!requester) return;
  const result = await reengagement.listCandidates({
    studyId: req.query.study,
    outcome: req.query.outcome || undefined,
    limit: req.query.limit,
    offset: req.query.offset,
    familyWhere: familyScope(req),
  }, requester);
  res.set("Cache-Control", "no-store");
  res.status(200).json({ ...result, canApprove: reengagement.canApprove(requester) });
});

// GET /api/reengagement?family=
exports.listForFamily = asyncHandler(async (req, res) => {
  const requester = await requireRequester(req, res);
  if (!requester) return;
  const exceptions = await reengagement.listForFamily(req.query.family, requester);
  res.set("Cache-Control", "no-store");
  res.status(200).json({ exceptions, canApprove: reengagement.canApprove(requester) });
});

// POST /api/reengagement  { childId, studyId, rationale, expiresAt? }
// Sends no email or other message to the family.
exports.create = asyncHandler(async (req, res) => {
  const requester = await requireRequester(req, res);
  if (!requester) return;
  const { exception, created } = await reengagement.createException({
    childId: req.body.childId,
    studyId: req.body.studyId,
    rationale: req.body.rationale,
    expiresAt: req.body.expiresAt,
    direct: req.body.direct === true,
  }, requester);
  if (created) {
    await logDecision(exception.DirectRecruitment ? "Added to Re-engagement Recruitment" : "Re-engagement Allowed",
      requester, exception);
  }
  res.status(created ? 201 : 200).json({ exception, created });
});

// DELETE /api/reengagement/:id
exports.revoke = asyncHandler(async (req, res) => {
  const requester = await requireRequester(req, res);
  if (!requester) return;
  const { exception, revoked } = await reengagement.revokeException(req.params.id, requester);
  if (revoked) await logDecision("Re-engagement Revoked", requester, exception);
  res.status(200).json({ exception });
});
