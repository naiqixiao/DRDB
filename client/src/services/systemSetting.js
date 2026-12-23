import api from "@/services/api";

export default {
  getSettings(key) {
    return api().get("systemSetting", { params: { key } });
  },
  updateSetting(setting) {
    return api().post("systemSetting", setting);
  },
  saveOperationsSettings(changes) {
    return api().put("systemSetting/operations", changes);
  },
  getOperationsSettings() {
    return api().get("systemSetting/operations");
  },
};
