import api from "./api";
import { useMainStore } from "@/stores/mainStore";

export default {
  previewTemplate(sample) {
    return api().post("gmail/template-preview", sample);
  },
  preview(emailInfo) {
    return api().post("gmail/preview", { ...emailInfo, lab: emailInfo.lab ?? useMainStore().lab });
  },
  // What the next send would do to the schedule's conversations; the send must present its token.
  conversation(emailInfo) {
    return api().post("gmail/conversation", { ...emailInfo, lab: emailInfo.lab ?? useMainStore().lab });
  },
  // The personal line a new study invitation starts with ("" when none applies).
  invitationOpening(emailInfo) {
    return api().post("gmail/invitation-opening", { ...emailInfo, lab: useMainStore().lab });
  },
  sendTest(emailInfo) {
    return api().post("gmail/send-test", { ...emailInfo, lab: emailInfo.lab ?? useMainStore().lab });
  },
  send(emailInfo) {
    emailInfo.lab = useMainStore().lab;
    return api().post("gmail/send", emailInfo);
  },
};
