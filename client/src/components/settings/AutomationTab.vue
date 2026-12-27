<template>
  <ConfirmDlg ref="confirmD" />

  <div class="d-flex align-center flex-wrap ga-2 mb-3">
    <v-chip-group v-model="section" mandatory color="primary">
      <v-chip value="rules" filter>Rules</v-chip>
      <v-chip value="tasks" filter>Scheduled tasks</v-chip>
      <v-chip value="backlog" filter>Stale backlog<span v-if="staleBacklog?.totalOpen">&nbsp;({{ staleBacklog.totalOpen }})</span></v-chip>
    </v-chip-group>
    <v-spacer />
    <v-btn v-if="section !== 'backlog'" variant="text" size="small" color="primary" prepend-icon="mdi-refresh"
      :loading="scheduledJobsLoading" :disabled="holidayModeSaving" @click="loadScheduledJobs">Refresh</v-btn>
    <v-btn v-else variant="text" size="small" color="primary" prepend-icon="mdi-refresh"
      :loading="staleBacklogLoading" @click="loadStaleBacklog">Refresh</v-btn>
  </div>

  <v-alert v-if="scheduledJobsError && section !== 'backlog'" density="compact" type="error" variant="tonal" class="mb-3">
    {{ scheduledJobsError }}
  </v-alert>

  <v-window v-model="section">
    <v-window-item value="rules">
      <v-row>
        <v-col cols="12" md="6">
          <SettingsCard title="Family communication" icon="mdi-message-outline" class="mb-4">
            <v-select :model-value="labSettingsConfig.defaultContactMethod" label="Default contact method"
              :items="contactMethods" density="compact" variant="outlined" hide-details
              :loading="savingContactMethod" :disabled="!labSettingsReady || savingContactMethod || store.trainingMode"
              @update:model-value="saveContactMethod" />
            <p class="text-body-2 text-medium-emphasis mt-2">
              Applies when a family has no recorded preference. Reminders first use the channel used to arrange the visit.
              Online visits use email when available. Messaging permissions and opt-outs still apply.
            </p>
            <v-alert v-if="labSettingsError" type="error" density="compact" variant="tonal" class="mt-2">{{ labSettingsError }}</v-alert>
          </SettingsCard>
          <SettingsCard title="Schedule rules" icon="mdi-calendar-check-outline">
            <v-switch v-model="labSettingsConfig.autoCompletion" label="Auto-Complete Passed Schedules" color="primary" hide-details density="compact" @change="saveLabSettings" />
            <div class="d-flex align-start mb-2 pl-2 ga-2">
              <span class="text-body-2 text-medium-emphasis mt-2 text-no-wrap">Mark as completed after</span>
              <div style="max-width: 100px">
                <v-text-field v-model.number="labSettingsConfig.autoCompletionDays" type="number" min="1" max="14" density="compact"
                  variant="outlined" hint="1 – 14 days" persistent-hint :rules="[(v) => (v >= 1 && v <= 14) || '1–14']"
                  :disabled="!labSettingsConfig.autoCompletion" @change="saveLabSettings" />
              </div>
              <span class="text-body-2 text-medium-emphasis mt-2">days</span>
            </div>

            <v-text-field v-for="field in autoClosurePreferences" :key="field.key" v-model.number="labSettingsConfig[field.key]"
              :label="field.label" type="number" min="0" max="365" step="1" density="compact" variant="outlined"
              hint="0 turns this rule off" persistent-hint :disabled="field.requiresAutoCompletion !== labSettingsConfig.autoCompletion"
              :rules="[validAutoClosureDays]" class="mb-3" @change="saveLabSettings" />

            <v-switch v-model="labSettingsConfig.allowUpdateCompleted" label="Allow Editing Completed Schedules" color="primary" hide-details density="compact" @change="saveLabSettings" />

            <v-divider class="my-3" />
            <v-switch :model-value="reengagementApprovalRequired" label="Require approval before re-engaging families"
              hint="When enabled, an Admin, PI, or Lab manager must approve each child and study before recruitment."
              persistent-hint color="primary" density="compact" :disabled="reengagementPolicyBusy" @update:model-value="saveReengagementPolicy" />
          </SettingsCard>
        </v-col>

        <v-col cols="12" md="6">
          <SettingsCard title="Researcher emails" icon="mdi-bell-outline">
            <div class="d-flex align-center flex-wrap ga-3">
              <span class="text-body-2 font-weight-bold">Holiday mode</span>
              <v-chip v-if="holidayMode" color="warning" size="small">Daily reminders paused</v-chip>
              <v-spacer />
              <v-switch :model-value="holidayMode === true" color="primary" hide-details density="compact" label="Pause daily researcher emails"
                :loading="holidayModeSaving" :disabled="holidayMode === null || holidayModeSaving" @update:model-value="saveHolidayMode" />
            </div>
            <p class="text-caption text-medium-emphasis">
              Pauses experimenter reminders, completion and rejection prompts, and deferred follow-ups
              for this lab until you turn it off. Enabled tasks then resume at their next scheduled time.
              Family emails and weekly reports continue as configured.
            </p>
            <v-alert v-if="holidayModeError" type="error" variant="tonal" density="compact" class="mt-3">{{ holidayModeError }}</v-alert>

            <v-divider class="my-4" />
            <div class="d-flex align-center flex-wrap ga-3">
              <span class="text-body-2 font-weight-bold">Weekly lab activity report</span>
              <v-chip size="x-small" :color="activityReportEnabled ? 'success' : 'warning'" variant="tonal">{{ activityReportEnabled ? 'On' : 'Off' }}</v-chip>
              <v-spacer />
              <v-switch v-model="activityReportEnabled" color="primary" density="compact" :disabled="!activityReportReady || activityReportSaving" hide-details label="Enable weekly report" @update:model-value="saveActivityReportToggle" />
            </div>
            <p class="text-caption text-medium-emphasis mb-3">Runs Mondays at 5:00 a.m. in the lab's configured timezone.</p>
            <div class="d-flex align-start flex-wrap ga-3">
              <v-text-field v-model="activityReportRecipient" type="email" label="Report recipient" :disabled="!activityReportReady"
                placeholder="Lab email" hint="Leave blank to use the lab email." persistent-hint density="compact" variant="outlined" style="min-width: 240px" />
              <v-btn color="primary" variant="tonal" height="40" :loading="activityReportSaving" :disabled="!activityReportReady" @click="saveActivityReportSettings">Save settings</v-btn>
            </div>
            <v-alert v-if="activityReportError" type="error" variant="tonal" density="compact" class="mt-3">{{ activityReportError }}</v-alert>
          </SettingsCard>
        </v-col>
      </v-row>
    </v-window-item>

    <v-window-item value="tasks">
      <SettingsCard title="Scheduled Backend Tasks" icon="mdi-calendar-clock-outline">
        <p class="text-body-2 mb-3 text-muted">
          Automated backend jobs configured on the server. Configurable tasks can be
          adjusted per lab; system tasks run globally and cannot be modified.
        </p>
        <v-progress-linear v-if="scheduledJobsLoading" indeterminate color="primary" />
        <template v-else>
          <v-table density="compact">
            <thead>
              <tr>
                <th class="text-left">Task</th>
                <th class="text-left">Description</th>
                <th class="text-left" style="min-width: 250px">Run Time</th>
                <th class="text-left">Status</th>
                <th class="text-left">Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="job in editableJobs" :key="job.id">
                <td class="text-body-2">{{ job.name }}</td>
                <td class="text-body-2">{{ job.description || "No description." }}</td>
                <td>
                  <div class="d-flex align-center ga-2 py-1">
                    <span class="text-caption text-medium-emphasis text-no-wrap">Every Day at</span>
                    <v-text-field v-model="jobDrafts[job.id].time" type="time" density="compact" variant="outlined" hide-details style="min-width: 120px; max-width: 130px" />
                    <v-btn size="small" color="primary" variant="tonal" :loading="Boolean(jobActionLoading[job.id])" @click="saveJobRuntime(job)">Save</v-btn>
                  </div>
                </td>
                <td>
                  <v-chip :color="job.enabled && !(holidayMode && job.researcherReminder) ? 'success' : 'warning'" size="x-small" variant="tonal">
                    {{ !job.enabled ? "Shut down" : holidayMode && job.researcherReminder ? "Paused" : "Active" }}
                  </v-chip>
                </td>
                <td>
                  <v-btn v-if="job.enabled" size="small" color="warning" variant="tonal" prepend-icon="mdi-power"
                    :loading="Boolean(jobActionLoading[job.id])" @click="setJobEnabled(job, false)">Shutdown</v-btn>
                  <v-btn v-else size="small" color="success" variant="tonal" prepend-icon="mdi-play"
                    :loading="Boolean(jobActionLoading[job.id])" @click="setJobEnabled(job, true)">Resume</v-btn>
                </td>
              </tr>
              <tr v-if="!editableJobs.length">
                <td colspan="5" class="text-medium-emphasis py-3">No configurable tasks found.</td>
              </tr>
            </tbody>
          </v-table>

          <v-expansion-panels variant="accordion" class="mt-3">
            <v-expansion-panel>
              <v-expansion-panel-title>
                <span class="text-body-2 font-weight-bold mr-2">System Tasks</span>
                <v-chip size="x-small" color="secondary" variant="tonal">{{ readonlyJobs.length }}</v-chip>
              </v-expansion-panel-title>
              <v-expansion-panel-text>
                <v-table density="compact">
                  <thead>
                    <tr>
                      <th class="text-left">Task</th>
                      <th class="text-left">Description</th>
                      <th class="text-left">Schedule</th>
                      <th class="text-left">Status</th>
                      <th class="text-left">Timezone</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="job in readonlyJobs" :key="job.id">
                      <td class="text-body-2">{{ job.name }}</td>
                      <td class="text-body-2">{{ job.description || "No description." }}</td>
                      <td class="text-body-2">{{ job.schedule }}</td>
                      <td>
                        <v-chip :color="job.enabled ? 'success' : 'warning'" size="x-small" variant="tonal">{{ job.enabled ? "Active" : "Shut down" }}</v-chip>
                      </td>
                      <td class="text-body-2">{{ job.timezone }}</td>
                    </tr>
                    <tr v-if="!readonlyJobs.length">
                      <td colspan="5" class="text-medium-emphasis py-3">No system tasks found.</td>
                    </tr>
                  </tbody>
                </v-table>
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
        </template>
      </SettingsCard>
    </v-window-item>

    <v-window-item value="backlog">
      <SettingsCard title="Stale Appointment Backlog" icon="mdi-alert-circle-outline" color="warning">
        <p class="text-caption text-medium-emphasis mb-3">
          Open appointments with no update in the last
          {{ staleBacklog ? staleBacklog.maxAgeDays : 13 }} days — anything
          auto-completion may not have closed yet. Read-only.
        </p>
        <v-alert v-if="staleBacklogError" type="error" variant="tonal" density="compact" class="mb-3">{{ staleBacklogError }}</v-alert>
        <v-progress-linear v-if="staleBacklogLoading" indeterminate />
        <template v-else-if="staleBacklog">
          <v-row dense>
            <v-col cols="6" sm="3">
              <v-card variant="tonal" class="pa-3 text-center">
                <div class="text-h6">{{ staleBacklog.totalOpen }}</div>
                <div class="text-caption">open past threshold</div>
              </v-card>
            </v-col>
            <v-col cols="6" sm="3">
              <v-card variant="tonal" class="pa-3 text-center">
                <div class="text-h6">{{ staleBacklog.deferred }}</div>
                <div class="text-caption">deferred</div>
              </v-card>
            </v-col>
            <v-col cols="12" sm="6">
              <v-card variant="tonal" class="pa-3 text-center">
                <div class="text-h6">{{ staleBacklog.optedOutLabs.length }}</div>
                <div class="text-caption">opted-out labs</div>
              </v-card>
            </v-col>
          </v-row>
          <v-table density="compact" class="mt-3">
            <thead>
              <tr>
                <th>Status</th>
                <th class="text-right">Open</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(count, status) in staleBacklog.byStatus" :key="status">
                <td>{{ status }}</td>
                <td class="text-right">{{ count }}</td>
              </tr>
              <tr v-if="!staleBacklog.totalOpen">
                <td colspan="2" class="text-medium-emphasis">None older than the threshold.</td>
              </tr>
            </tbody>
          </v-table>
          <div v-if="staleBacklog.optedOutLabs.length" class="text-caption mt-2">
            Opted-out labs (not auto-closed): {{ staleBacklog.optedOutLabs.join(", ") }}
          </div>
        </template>
      </SettingsCard>
    </v-window-item>
  </v-window>
</template>

<script>
import jobsService from "@/services/jobs";
import systemSetting from "@/services/systemSetting";
import SettingsCard from "@/components/settings/SettingsCard.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import { useMainStore } from "@/stores/mainStore";

export default {
  name: "SettingsAutomationTab",
  components: { SettingsCard, ConfirmDlg },
  setup() {
    return { store: useMainStore() };
  },
  data() {
    return {
      section: "rules",
      reengagementApprovalRequired: false,
      reengagementPolicyBusy: true,
      labSettingsReady: false,
      labSettingsError: "",
      savingContactMethod: false,
      contactMethods: [
        { title: "Email", value: "email" },
        { title: "Text message (SMS)", value: "text" },
        { title: "WhatsApp", value: "whatsapp" },
      ],
      labSettingsConfig: {
        defaultContactMethod: "email",
        autoCompletion: true,
        allowUpdateCompleted: false,
        autoCompletionDays: 2,
        staleScheduleDays: 13,
        deferralGraceDays: 0,
        outreachStaleDays: 0,
        staleCeilingDays: 0,
      },
      autoClosurePreferences: [
        { key: "deferralGraceDays", label: "Reject deferred invitations after days past availability", requiresAutoCompletion: true },
        { key: "outreachStaleDays", label: "Reject outreach invitations after days of inactivity", requiresAutoCompletion: true },
        { key: "staleCeilingDays", label: "Reject stale invitations after days of inactivity when auto-completion is off", requiresAutoCompletion: false },
      ],
      holidayMode: null,
      holidayModeSaving: false,
      holidayModeError: "",
      scheduledJobs: [],
      scheduledJobsLoading: false,
      scheduledJobsError: null,
      staleBacklog: null,
      staleBacklogLoading: false,
      staleBacklogError: null,
      activityReportRecipient: "",
      activityReportEnabled: false,
      activityReportSavedEnabled: false,
      activityReportReady: false,
      activityReportSaving: false,
      activityReportError: null,
      jobDrafts: {},
      jobActionLoading: {},
    };
  },
  computed: {
    editableJobs() {
      return this.scheduledJobs.filter((j) => j.editable);
    },
    readonlyJobs() {
      return this.scheduledJobs.filter((j) => !j.editable);
    },
  },
  mounted() {
    this.loadScheduledJobs();
    this.loadStaleBacklog();
    this.loadLabSettings();
    this.loadReengagementPolicy();
  },
  methods: {
    async loadStaleBacklog() {
      this.staleBacklogLoading = true;
      this.staleBacklogError = null;
      try {
        const response = await jobsService.getStaleBacklog();
        this.staleBacklog = response.data;
      } catch (error) {
        this.staleBacklog = null;
        this.staleBacklogError = "Failed to load the stale appointment backlog.";
      } finally {
        this.staleBacklogLoading = false;
      }
    },
    async saveHolidayMode(enabled) {
      if (this.holidayModeSaving || this.holidayMode === null) return;
      this.holidayModeSaving = true;
      this.holidayModeError = "";
      try {
        const { data } = await jobsService.updateHolidayMode(enabled);
        this.holidayMode = data.holidayMode;
      } catch {
        this.holidayMode = null;
        this.holidayModeError = "Could not confirm holiday mode. Refresh to check its status.";
      } finally {
        this.holidayModeSaving = false;
      }
    },
    async loadScheduledJobs() {
      this.scheduledJobsLoading = true;
      this.holidayMode = null;
      this.holidayModeError = "";
      this.scheduledJobsError = null;

      try {
        const response = await jobsService.getScheduledJobs();
        this.scheduledJobs = response.data.jobs || [];
        if (typeof response.data.holidayMode === "boolean") {
          this.holidayMode = response.data.holidayMode;
        } else {
          this.holidayModeError = "Holiday mode is unavailable. Refresh to try again.";
        }
        this.scheduledJobs.forEach((job) => {
          const existing = this.jobDrafts[job.id] || {};
          this.jobDrafts[job.id] = { time: existing.time || this.dailyCronToTime(job.cron) };
        });
      } catch (error) {
        this.scheduledJobs = [];
        this.scheduledJobsError = "Failed to load scheduled backend tasks.";
      }

      this.scheduledJobsLoading = false;
      try {
        this.activityReportReady = false;
        const response = await jobsService.getActivityReportSettings();
        this.activityReportRecipient = response.data.recipient || "";
        this.activityReportEnabled = response.data.enabled === true;
        this.activityReportSavedEnabled = this.activityReportEnabled;
        this.activityReportError = null;
        this.activityReportReady = true;
      } catch (error) {
        this.activityReportError = "Failed to load weekly report settings.";
      }
    },
    async saveActivityReportSettings() {
      this.activityReportSaving = true;
      this.activityReportError = null;
      try {
        const response = await jobsService.updateActivityReportSettings({ recipient: this.activityReportRecipient, enabled: this.activityReportEnabled });
        this.activityReportRecipient = response.data.recipient;
        this.activityReportEnabled = response.data.enabled;
        this.activityReportSavedEnabled = response.data.enabled;
        this.$refs.confirmD.open("Saved", "Report settings saved.", { color: "success", noconfirm: true });
      } catch (error) {
        this.activityReportError = error?.response?.data?.message || "Failed to save report settings.";
      } finally {
        this.activityReportSaving = false;
      }
    },
    async saveActivityReportToggle(enabled) {
      this.activityReportSaving = true;
      this.activityReportError = null;
      try {
        const response = await jobsService.updateActivityReportSettings({ recipient: this.activityReportRecipient, enabled });
        this.activityReportEnabled = response.data.enabled;
        this.activityReportSavedEnabled = response.data.enabled;
        this.activityReportRecipient = response.data.recipient;
      } catch (error) {
        this.activityReportEnabled = this.activityReportSavedEnabled;
        this.activityReportError = error?.response?.data?.message || "Failed to update weekly report status.";
      } finally {
        this.activityReportSaving = false;
      }
    },
    dailyCronToTime(cronExpression) {
      const parts = (cronExpression || "").split(" ");
      if (parts.length !== 5) return "";

      const minute = Number(parts[0]);
      const hour = Number(parts[1]);
      if (Number.isNaN(minute) || Number.isNaN(hour)) return "";

      return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    },
    timeToCron(timeValue) {
      const raw = (timeValue || "").trim();
      if (!raw) return null;

      // Supports both "HH:mm" and locale strings like "hh:mm AM/PM".
      const match = raw.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
      if (!match) return null;

      let hour = Number(match[1]);
      const minute = Number(match[2]);
      const meridiem = match[3] ? match[3].toUpperCase() : null;

      if (Number.isNaN(hour) || Number.isNaN(minute) || minute < 0 || minute > 59) {
        return null;
      }

      if (meridiem) {
        if (hour < 1 || hour > 12) return null;
        if (meridiem === "AM") {
          hour = hour === 12 ? 0 : hour;
        } else {
          hour = hour === 12 ? 12 : hour + 12;
        }
      } else if (hour < 0 || hour > 23) {
        return null;
      }

      return `${minute} ${hour} * * *`;
    },
    async saveJobRuntime(job) {
      const nextCron = this.timeToCron(this.jobDrafts[job.id]?.time);
      if (!nextCron) {
        this.$refs.confirmD.open("Invalid Time", "Please choose a valid time before saving.", { color: "warning", noconfirm: true });
        return;
      }

      this.jobActionLoading[job.id] = true;
      try {
        await jobsService.updateScheduledJob(job.id, { cron: nextCron });
        this.$refs.confirmD.open("Updated", `${job.name} runtime has been updated.`, { color: "success", noconfirm: true });
        await this.loadScheduledJobs();
      } catch (error) {
        const message = error?.response?.data?.message || "Could not update this task runtime.";
        this.$refs.confirmD.open("Error", message, { color: "error", noconfirm: true });
      }
      this.jobActionLoading[job.id] = false;
    },
    async setJobEnabled(job, enabled) {
      this.jobActionLoading[job.id] = true;
      try {
        await jobsService.updateScheduledJob(job.id, { enabled });
        this.$refs.confirmD.open(
          "Updated",
          enabled ? `${job.name} has resumed.` : `${job.name} has been shut down.`,
          { color: "success", noconfirm: true }
        );
        await this.loadScheduledJobs();
      } catch (error) {
        const message =
          error?.response?.data?.message ||
          (enabled ? "Could not resume this task." : "Could not shut down this task.");
        this.$refs.confirmD.open("Error", message, { color: "error", noconfirm: true });
      }
      this.jobActionLoading[job.id] = false;
    },
    async loadReengagementPolicy() {
      try {
        const key = `LabReengagementApproval_${this.store.lab}`;
        const { data } = await systemSetting.getSettings(key);
        this.reengagementApprovalRequired = data?.SettingKey === key && data.SettingValue === "true";
        this.reengagementPolicyBusy = false;
      } catch (error) {
        this.$refs.confirmD.open("Settings unavailable", "Could not load the re-engagement setting.", { color: "error", noconfirm: true });
      }
    },
    async saveReengagementPolicy(required) {
      this.reengagementPolicyBusy = true;
      try {
        await systemSetting.updateSetting({
          SettingKey: `LabReengagementApproval_${this.store.lab}`,
          SettingValue: String(required),
        });
        this.reengagementApprovalRequired = required;
      } catch (error) {
        this.$refs.confirmD.open("Settings unchanged", "Could not save the re-engagement setting.", { color: "error", noconfirm: true });
      } finally {
        this.reengagementPolicyBusy = false;
      }
    },
    async loadLabSettings() {
      try {
        const labId = this.store.lab;
        if (!labId) return;
        const response = await systemSetting.getSettings(`LabSettings_${labId}`);
        if (labId !== this.store.lab) return;
        if (response.data && response.data.SettingValue) {
          // Drop the retired auto-cancellation keys so the next save removes them.
          const { autoCancellation, autoCancellationDays, ...val } = JSON.parse(response.data.SettingValue);
          this.labSettingsConfig = { ...this.labSettingsConfig, ...val };
        }
        this.store.setLabSettings({ ...this.labSettingsConfig });
        this.labSettingsReady = true;
      } catch (err) {
        this.labSettingsError = "Unable to load the lab preferences. Reload Settings to try again.";
        console.error("Failed to load lab settings:", err);
      }
    },
    validAutoClosureDays(value) {
      return (Number.isInteger(value) && value >= 0 && value <= 365) || "Enter a whole number from 0 to 365.";
    },
    async saveContactMethod(value) {
      if (!this.labSettingsReady || this.savingContactMethod) return;
      this.savingContactMethod = true;
      const previous = this.labSettingsConfig.defaultContactMethod;
      this.labSettingsConfig.defaultContactMethod = value;
      try {
        if (!await this.saveLabSettings()) this.labSettingsConfig.defaultContactMethod = previous;
      } finally {
        this.savingContactMethod = false;
      }
    },
    async saveLabSettings() {
      if (!this.labSettingsReady) return false;
      try {
        const labId = this.store.lab;
        if (!labId) return;

        if (this.autoClosurePreferences.some(({ key }) =>
          this.validAutoClosureDays(this.labSettingsConfig[key]) !== true
        )) return;

        // Clamp the duration fields to their valid range (1–14 days)
        const clamp = (val, min, max, fallback) => {
          const n = parseInt(val, 10);
          if (isNaN(n) || n < min) return fallback;
          if (n > max) return max;
          return n;
        };
        this.labSettingsConfig.autoCompletionDays = clamp(this.labSettingsConfig.autoCompletionDays, 1, 14, 2);
        this.labSettingsConfig.staleScheduleDays = clamp(this.labSettingsConfig.staleScheduleDays, 1, 14, 13);

        await systemSetting.updateSetting({
          SettingKey: `LabSettings_${labId}`,
          SettingValue: JSON.stringify(this.labSettingsConfig),
        });

        if (labId === this.store.lab) this.store.setLabSettings({ ...this.labSettingsConfig });
        return true;
      } catch (err) {
        this.$refs.confirmD.open("Lab preferences unchanged", err?.response?.data?.message ||
          "Could not save the lab preferences.", { color: "error", noconfirm: true });
        console.error("Failed to save lab settings:", err);
      }
    },
  },
};
</script>
