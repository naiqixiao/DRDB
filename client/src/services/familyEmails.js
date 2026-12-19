import api from "./api";

// The server searches the signed-in user's lab Gmail mailbox.
export default {
  list(familyId, pageToken) {
    return api().get(`family-emails/${familyId}`, { params: pageToken ? { pageToken } : {} });
  },
};
