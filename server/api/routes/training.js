const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const verifyToken = require("../middleware/verify-token");
const workspace = require("../services/training/workspace");
const account = require("../services/training/account");

router.use(
  verifyToken,
  asyncHandler(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    req.member = await workspace.member(req.userData.id);
    next();
  })
);
const route = fn => asyncHandler(async (req, res) => res.json(await fn(req.member, req.body, req)));
const change = action =>
  route((user, body, req) =>
    workspace.mutate(user, Number(req.get("X-Training-Session")), { ...body, action: action || body.action })
  );

router.get("/progress", route(require("../services/training/progress").roster));
router.get("/access", route(workspace.access));
router.get("/status", route(workspace.status));
router.post("/start", route(workspace.start));
router.post("/pause", change("pause"));
router.post("/resume", change("resume"));
router.post("/reset", change("reset"));
router.delete("/", change("end"));
router.post(
  "/action",
  (req, res, next) => {
    if (
      ![
        "family",
        "note",
        "recruit",
        "outcome",
        "mail",
        "record",
        "retry",
        "siblings",
        "offer",
        "poll",
        "confirm",
        "move",
        "cancel",
        "send"
      ].includes(req.body.action)
    ) {
      return res.status(400).json({ message: "Unknown practice action." });
    }
    next();
  },
  change()
);
router.post(
  "/verify-email",
  route((user, input, req) => account.verify(user, input, Number(req.get("X-Training-Session")) || undefined))
);
router.post(
  "/google",
  route((user, input, req) => account.admin(user, input, req.get("origin")))
);
const trainers = ["Admin", "PI", "Lab manager"];
router.use((error, req, res, next) => {
  // Trainees get a generic message; keep the real cause in the server log.
  if (!error.trainingError) console.error("Training request failed:", req.method, req.path, error);
  const trainer = trainers.includes(req.member?.Role);
  const hideSetup = !trainer && /google|account|reconnect|drive|folder/i.test(error.message);
  // Trainers setting up the Google account need the real reason (API not
  // enabled, redirect URI not registered, folder not writable, ...).
  const detail = req.path === "/google" && trainer && !error.trainingError &&
    String(error.response?.data?.error?.message || error.response?.data?.error_description ||
      error.response?.data?.error || error.message || "").slice(0, 240);
  res.status(error.trainingError ? error.status : 500).json({
    message: hideSetup
      ? "Practice email is unavailable. Continue in DRDB or contact your trainer."
      : error.trainingError
      ? error.message
      : detail
      ? "Google setup failed: " + detail
      : "Training is unavailable. Check the configuration and try again."
  });
});
module.exports = router;
