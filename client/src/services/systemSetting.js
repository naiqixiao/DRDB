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
  getGoogleCredentialsStatus() {
    return api().get("systemSetting/google-credentials");
  },
  checkGoogleCredentials(payload) {
    return api().post("systemSetting/google-credentials/check", payload);
  },
  installGoogleCredentials(payload) {
    return api().post("systemSetting/google-credentials", payload);
  },
};
