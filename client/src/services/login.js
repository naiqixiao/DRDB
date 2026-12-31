import api from "./api";
import { useMainStore } from "@/stores/mainStore";

export default {
  register(credentials) {
    credentials.lab = useMainStore().lab;
    credentials.User = {
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }

    return api().post("user/signup", credentials);
  },
  login(credentials) {
    return api().post("user/login", credentials);
  },
  check_login() {
    return api().post("user/checklogin");
  },
  renew(passive = false, activityAgeMs = 0) {
    return api().post("user/renew", { passive, activityAgeMs });
  },
  logout() {
    const User = {
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    return api().post("user/logout", User);
  },
  changePassword(credentials) {
    credentials.lab = useMainStore().lab;
    credentials.User = {
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName

    }
    return api().post("user/changePassword", credentials);
  },
  forcePasswordReset(credentials) {
    return api().post("user/forcePasswordReset", credentials);
  },
  resetPassword(credentials) {
    credentials.User = {
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    return api().post("user/resetPassword", credentials);
  },
};
