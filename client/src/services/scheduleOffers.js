import api from "./api";

// Offer times with Google Forms (docs/google-forms-time-slot-offers-plan.md).
// The server scopes every call to the signed-in user's lab.
export default {
  get(scheduleId) {
    return api().get(`schedule-offers/schedule/${scheduleId}`);
  },
  availability(scheduleId, slots, durationMinutes) {
    return api().post(`schedule-offers/schedule/${scheduleId}/availability`, { slots, durationMinutes });
  },
  create(scheduleId, payload) {
    // Creating, publishing and checking a Google Form takes several Google calls.
    return api().post(`schedule-offers/schedule/${scheduleId}`,
      payload, { timeout: 90000 });
  },
  // Tentative room-calendar holds still standing for a schedule's offers.
  holds(scheduleId) {
    return api().get(`schedule-offers/schedule/${scheduleId}/holds`);
  },
  decideHolds(scheduleId, remove) {
    return api().post(`schedule-offers/schedule/${scheduleId}/holds`, { remove });
  },
  withdraw(offerId) {
    return api().post(`schedule-offers/${offerId}/withdraw`);
  },
  markSeen(offerId) {
    return api().post(`schedule-offers/${offerId}/seen`);
  },
  bookingCheck(offerId) {
    return api().post(`schedule-offers/${offerId}/booking-check`);
  },
  checkReplies() {
    return api().post("schedule-offers/check-replies", {}, { timeout: 90000 });
  },
  badges() {
    return api().get("schedule-offers/badges");
  },
  summaries(scheduleIds) {
    return api().get("schedule-offers/summaries", { params: { ids: scheduleIds.join(",") } });
  },
  schedules(scheduleIds) {
    return api().get("schedule-offers/schedules", { params: { ids: scheduleIds.join(",") } });
  },
};
