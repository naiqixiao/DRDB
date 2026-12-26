import api from "./api";
import { useMainStore } from "@/stores/mainStore";

export default {
  getFamily(id) {
    return api().get(`sms/families/${id}`, { params: { lab: useMainStore().lab } });
  },
  updateFamily(id, changes, reason) {
    return api().patch(`sms/families/${id}`, {
      changes,
      reason: reason ?? null,
      lab: useMainStore().lab,
    });
  },
};
