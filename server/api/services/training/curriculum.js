const lessons = [
  ["family", "Register a family", "Family records"],
  ["contact", "Update contact details", "Family records"],
  ["addchild", "Add a new child", "Family records"],
  ["fixchild", "Correct a child’s details", "Family records"],
  ["merge", "Merge a duplicate child", "Family records"],
  ["recruit", "Recruit an eligible child", "Recruitment and contact"],
  ["decline", "Handle a declined invitation", "Recruitment and contact"],
  ["defer", "Pause family contact", "Recruitment and contact"],
  ["withdraw", "Record a withdrawal", "Recruitment and contact"],
  ["confirm", "Arrange an appointment", "Scheduling"],
  ["move", "Reschedule a visit", "Scheduling"],
  ["siblings", "Coordinate siblings", "Scheduling"],
  ["multistudy", "Book two studies in one visit", "Scheduling"],
  ["complete", "Close a completed visit", "Visit outcomes"],
  ["missed", "Document a missed visit", "Visit outcomes"]
];
const outcomes = {
  decline: [9, "Rejected"],
  defer: [10, "Follow up later"],
  withdraw: [5, "Do not contact"],
  complete: [4, "Completed"],
  missed: [13, "No Show"]
};
const recordCases = ["contact", "addchild", "fixchild", "merge"];
// Sessions seeded before a case was added have no family for it. `saved` is a
// live workspace or an archived result's milestones.
const casesFor = saved =>
  lessons.filter(([key]) => {
    if (key === "multistudy") return !!(saved.multiId || saved.multiStudy);
    if (recordCases.includes(key)) return !!(saved.records || saved.recordCases);
    return true;
  });
module.exports = { lessons, outcomes, recordCases, casesFor };
