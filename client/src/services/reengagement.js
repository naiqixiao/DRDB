import api from "./api";

export default {
  // Exceptions (active and past) for a family's children.
  listForFamily(familyId) {
    return api().get("reengagement", { params: { family: familyId } });
  },
  // Children with an earlier appointment for a study, with outcome and blockers.
  candidates(params) {
    return api().get("reengagement/candidates", { params });
  },
  create({ childId, studyId, rationale, expiresAt, direct }) {
    return api().post("reengagement", { childId, studyId, rationale, expiresAt, direct });
  },
  revoke(id) {
    return api().delete(`reengagement/${id}`);
  },
};
