import { resolveSelection } from "@/utils/scheduleEmailDrafts";
import api from "./api";
import { useMainStore } from "@/stores/mainStore";

export default {
  create(schedule) {
    schedule.lab = useMainStore().lab;
    schedule.User = {
      
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }

    return api().post("schedule/add", schedule);
  },
  // Email history of one schedule: its conversations and a chronological message list.
  emailHistory(scheduleId) {
    return api().get("schedule/emails", { params: { id: scheduleId, lab: useMainStore().lab } });
  },
  async emailAppointments(id, rows) {
    try {
      const resolved = await resolveSelection(id, rows, async scheduleId => {
        const { data } = await this.search({ id: scheduleId, trainingMode: useMainStore().trainingMode, limit: 1 });
        return data.schedules?.find(row => String(row.id) === String(scheduleId));
      });
      if (resolved) return resolved;
    } catch (error) {
      console.warn("Could not reload appointments for email", error.message);
    }
    // The save succeeded. Keep the draft visible but block delivery until it can be resolved.
    return rows.map(row => ({ ...row, FK_Schedule: null }));
  },
  search(schedule) {
    schedule.lab = useMainStore().lab;
    return api().get("schedule/", {
      params: schedule,
    });
  },
  searchFollowUps(schedule) {
    schedule.lab = useMainStore().lab;
    return api().get("schedule/followups", {
      params: schedule,
    });
  },
  today(schedule) {
    schedule.lab = useMainStore().lab;
    return api().get("schedule/today", {
      params: schedule,
    });
  },
  tomorrow(schedule) {
    schedule.lab = useMainStore().lab;
    return api().get("schedule/tomorrow", {
      params: schedule,
    });
  },
  week(schedule) {
    schedule.lab = useMainStore().lab;
    return api().get("schedule/week", {
      params: schedule,
    });
  },
  upcoming(limit = 7) {
    return api().get("schedule/upcoming", {
      params: {
        lab: useMainStore().lab,
        trainingMode: useMainStore().trainingMode,
        limit,
      },
    });
  },
  // Public: used on the login page, no auth required.
  parkingBoard() {
    return api().get("schedule/parkingBoard");
  },
  update(schedule) {
    schedule.User = {
      
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    schedule.lab = useMainStore().lab;
    return api().post("schedule/", schedule);
  },
  // "Family unavailable now, available after this date" — staff-side only.
  deferredFollowUps(params) {
    return api().get("schedule/deferred-follow-ups", { params });
  },
  defer(deferral) {
    return api().post("schedule/defer", deferral);
  },
  complete(schedule) {
    schedule.User = {
      
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    schedule.lab = useMainStore().lab;
    return api().post("schedule/complete", schedule);
  },
  remind(schedule) {
    schedule.User = {
      
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    schedule.lab = useMainStore().lab;
    return api().post("schedule/remind", schedule);
  },
  tyEmail(schedule) {
    schedule.User = {
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    schedule.lab = useMainStore().lab;
    return api().post("schedule/tyEmail", schedule);
  },
  delete(schedule) {
    schedule.User = {
      
      Name: useMainStore().name,
      Email: useMainStore().user,
      LabName: useMainStore().labName
    }
    schedule.lab = useMainStore().lab;
    return api().delete("schedule/", {
      params: schedule,
    });
  },
};
