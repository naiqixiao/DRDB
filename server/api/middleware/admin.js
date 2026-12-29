module.exports = (req, res, next) => {
  if (req.userData?.role !== "Admin") return res.sendStatus(403);
  next();
};
