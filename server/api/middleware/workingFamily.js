const asyncHandler = require("express-async-handler");
const { Op } = require("sequelize");
const db = require("../models/DRDB");

// Legacy records have no session. Never accept a practice family as either
// the source or destination of a working-mode child or conversation write.
function validId(value) {
  return ["string", "number"].includes(typeof value) &&
    /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

exports.parents = asyncHandler(async (req, res, next) => {
  const rows = Array.isArray(req.body) ? req.body : [req.body];
  if (!rows.length || rows.some(row => !validId(row?.FK_Family))) {
    return res.status(400).json({ message: "A family ID is required." });
  }
  const ids = [...new Set(rows.map(row => Number(row.FK_Family)))];
  const count = await db.family.count({ where: { id: { [Op.in]: ids }, TrainingSet: false, TrainingSessionId: null } });
  if (count !== ids.length) return res.status(404).json({ message: "Family unavailable." });
  next();
});

exports.record = name => asyncHandler(async (req, res, next) => {
  const input = req.method === "DELETE" ? req.query : req.body;
  if (!validId(input.id)) return res.status(400).json({ message: "A record ID is required." });
  const row = await db[name].findOne({
    where: { id: Number(input.id) }, attributes: ["FK_Family"],
    include: [{ model: db.family, required: true, attributes: [], where: { TrainingSet: false, TrainingSessionId: null } }],
  });
  if (!row) return res.status(404).json({ message: "Record unavailable." });
  if (req.method === "POST" && Object.hasOwn(input, "FK_Family") &&
      (!validId(input.FK_Family) || Number(input.FK_Family) !== row.FK_Family)) {
    return res.status(400).json({ message: "Cannot change the family of this record." });
  }
  next();
});
