import api from "./api";
import { useMainStore } from "@/stores/mainStore";

// One per message, kept for every retry. randomUUID needs HTTPS or localhost.
export const newRequestId = () => window.crypto?.randomUUID?.() ||
  Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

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
  getSettings() {
    return api().get("sms/settings", { params: { lab: useMainStore().lab } });
  },
  saveSender(sender) {
    return api().put("sms/settings/sender", { ...sender, lab: useMainStore().lab });
  },
  saveTemplate(type, { body, version }) {
    return api().put(`sms/settings/templates/${encodeURIComponent(type)}`, { body, version, lab: useMainStore().lab });
  },
  deleteTemplate(type) {
    return api().delete(`sms/settings/templates/${encodeURIComponent(type)}`, { params: { lab: useMainStore().lab } });
  },
  sendTest({ to, type, requestId }) {
    return api().post("sms/settings/test", { to, type, requestId, lab: useMainStore().lab });
  },
  previewText({ scheduleId, appointmentIds, type, body }) {
    const payload = { scheduleId, appointmentIds, type, lab: useMainStore().lab };
    if (body !== undefined) payload.body = body;
    return api().post("sms/preview", payload);
  },
  sendText({ scheduleId, appointmentIds, type, body, token, requestId }) {
    return api().post("sms/send", { scheduleId, appointmentIds, type, body, token, requestId, lab: useMainStore().lab });
  },
  listConversations({ view = "open", page = 1 } = {}) {
    return api().get("sms/conversations", { params: { view, page, lab: useMainStore().lab } });
  },
  listMembers() {
    return api().get("sms/members", { params: { lab: useMainStore().lab } });
  },
  getConversation(id) {
    return api().get(`sms/conversations/${id}`, { params: { lab: useMainStore().lab } });
  },
  changeConversation(id, changes) {
    return api().patch(`sms/conversations/${id}`, { changes, lab: useMainStore().lab });
  },
  replyConversation(id, { body, requestId, outsideHours }) {
    return api().post(`sms/conversations/${id}/reply`, { body, requestId, outsideHours, lab: useMainStore().lab });
  },
  settleMessage(id, sent) {
    return api().post(`sms/messages/${id}/settle`, { sent, lab: useMainStore().lab });
  },
};
