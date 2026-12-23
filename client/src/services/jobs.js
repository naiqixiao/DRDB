import api from "./api";

export default {
  getActivityReportSettings() {
    return api().get('jobs/activity-report');
  },
  updateActivityReportSettings(payload) {
    return api().put('jobs/activity-report', payload);
  },
  updateHolidayMode(enabled) {
    return api().put("jobs/holiday-mode", { enabled });
  },
  updateEmailOpenings(enabled, target = "reminders") {
    return api().put("jobs/email-openings", { enabled, target });
  },
  getScheduledJobs() {
    return api().get("jobs/scheduled");
  },

  updateScheduledJob(jobId, payload) {
    return api().put(`jobs/scheduled/${jobId}`, payload);
  },

  getStaleBacklog(params) {
    return api().get("schedule/staleBacklog", { params });
  },
};
