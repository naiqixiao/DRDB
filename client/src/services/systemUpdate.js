import api from "@/services/api";

export default {
  getStatus() {
    return api().get("systemUpdate");
  },
  check() {
    return api().post("systemUpdate/check", {});
  },
  start(version) {
    return api().post("systemUpdate/start", { version });
  },
  getVersion() {
    return api().get("systemUpdate/version");
  },
};
