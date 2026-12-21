const lessons = [
  ["family", "Register a family", "Families"],
  ["recruit", "Recruit an eligible child", "Families"],
  ["confirm", "Arrange an appointment", "Scheduling"],
  ["move", "Reschedule a visit", "Scheduling"],
  ["decline", "Handle a declined invitation", "Contact decisions"],
  ["defer", "Pause family contact", "Contact decisions"],
  ["withdraw", "Record a withdrawal", "Contact decisions"],
  ["complete", "Close a completed visit", "Visit outcomes"],
  ["missed", "Document a missed visit", "Visit outcomes"],
  ["siblings", "Coordinate siblings", "Scheduling"]
];
const outcomes = {
  decline: [9, "Rejected"],
  defer: [10, "Follow up later"],
  withdraw: [5, "Do not contact"],
  complete: [4, "Completed"],
  missed: [13, "No Show"]
};
module.exports = { lessons, outcomes };
