// Shared tables only serve working records. Keep both predicates until all
// legacy TrainingSet and session-linked families have been accounted for.
function familyScope() {
  return { TrainingSet: false, TrainingSessionId: null };
}
function joinedFamilyScope() {
  return { "$Family.TrainingSet$": false, "$Family.TrainingSessionId$": null };
}
module.exports = { familyScope, joinedFamilyScope };
