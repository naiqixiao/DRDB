<template>
  <div>
    <v-data-table :headers="headers" :items="displaySchedules" :items-per-page="parseInt(nofItems)" class="schedule-table" density="compact" mobile-breakpoint="sm"
      no-data-text="No study appointment to display." item-value="id" show-expand @click:row="rowSelected"
      :items-per-page-options="[
        { value: parseInt(nofItems), title: nofItems },
        { value: 2 * parseInt(nofItems), title: (2 * parseInt(nofItems)).toString() }
      ]">

      <template #item.participantInfo="{ item }">
        <div class="participant">
          <div class="participant-family">
            <div v-for="(appt, idx) in item.Appointments" :key="idx" class="study-line">
              <strong class="child-name"><template v-if="item.Appointments.length > 1">{{ idx + 1 }}. </template>{{ appt.Child?.Name || 'Unknown' }}</strong>
              <span class="secondary-text">
                {{ formatChildAge(appt.Child, item.AppointmentTime) }}<template
                  v-if="appt.Child?.Sex">, {{ appt.Child.Sex }}</template>
              </span>
            </div>

            <div class="family-line">
              <span><strong>Parent:</strong> {{ item.Family?.NamePrimary || 'Unknown' }}</span>
              <div class="family-controls">
                <span>Family ID {{ item.Family?.id }}</span>
                <v-tooltip text="Copy Family ID" location="top">
                  <template #activator="{ props }">
                    <v-btn v-bind="props" icon="mdi-content-copy" variant="text" size="small" density="comfortable"
                      aria-label="Copy Family ID" @click.stop="copyToClipboard(String(item.Family?.id))" />
                  </template>
                </v-tooltip>
                <v-tooltip text="View Family Details" location="top">
                  <template #activator="{ props }">
                    <v-btn v-bind="props" icon="mdi-account-details-outline" variant="text" size="small"
                      density="comfortable" color="primary" aria-label="View Family Details"
                      @click.stop="$emit('showFamily', item.Family)" />
                  </template>
                </v-tooltip>
              </div>
            </div>
            <div class="contact-line secondary-text">
              <span><strong>Phone:</strong> {{ PhoneFormated(item.Family?.Phone) }}</span>
              <span v-if="item.Family?.Email"><strong>Email:</strong> {{ item.Family.Email }}</span>
            </div>
          </div>

          <div class="participant-studies">
            <div v-for="(appt, idx) in item.Appointments" :key="idx" class="study-details">
              <div class="study-name">
                <template v-if="item.Appointments.length > 1">{{ idx + 1 }}. </template>{{ appt.Study?.StudyName || 'Study name unavailable' }}
              </div>
              <div class="lab-name">{{ studyLabName(appt.Study) }}</div>
              <div v-if="appt.PrimaryExperimenter?.[0]" class="study-contact secondary-text">
                <div v-if="appt.PrimaryExperimenter[0].Name"><strong>E1:</strong> {{ appt.PrimaryExperimenter[0].Name }}</div>
                <div v-if="appt.PrimaryExperimenter[0].Email" class="study-contact-line">
                  <a :href="'mailto:' + appt.PrimaryExperimenter[0].Email" @click.stop>{{ appt.PrimaryExperimenter[0].Email }}</a>
                  <v-tooltip text="Copy E1 email" location="top">
                    <template #activator="{ props }">
                      <v-btn v-bind="props" icon="mdi-content-copy" variant="text" size="x-small" density="comfortable"
                        aria-label="Copy E1 email" @click.stop="copyToClipboard(appt.PrimaryExperimenter[0].Email)" />
                    </template>
                  </v-tooltip>
                </div>
                <div v-if="appt.PrimaryExperimenter[0].Phone" class="study-contact-line">
                  <span>{{ PhoneFormated(appt.PrimaryExperimenter[0].Phone) }}</span>
                  <v-tooltip text="Copy E1 phone number" location="top">
                    <template #activator="{ props }">
                      <v-btn v-bind="props" icon="mdi-content-copy" variant="text" size="x-small" density="comfortable"
                        aria-label="Copy E1 phone number"
                        @click.stop="copyToClipboard(PhoneFormated(appt.PrimaryExperimenter[0].Phone))" />
                    </template>
                  </v-tooltip>
                </div>
              </div>
              <div v-else class="secondary-text"><strong>E1:</strong> Not assigned</div>
            </div>
          </div>
        </div>
      </template>

      <template #item.AppointmentTime="{ item }">
        <div class="study-time">
          <DateDisplay :date="item.AppointmentTime" format="long" :status="item.Status" compact />
        </div>
      </template>

      <template #item.Status="{ item }">
        <v-chip :color="getColor(item.Status, item.Completed)" variant="tonal" class="font-weight-bold" size="small">
          {{ item.Status === "Confirmed" && item.Completed ? "Completed" : item.Status }}
        </v-chip>
        <div v-if="offerSummaries[item.id]">
          <v-chip size="x-small" variant="tonal" class="mt-1 font-weight-bold"
            :color="offerSummaries[item.id].status === 'responded' ? 'success' : 'primary'"
            @click.stop="openOffer(item)">
            <span v-if="offerSummaries[item.id].unseen" class="offer-dot" aria-label="New response"></span>
            {{ offerLabel(offerSummaries[item.id]) }}
          </v-chip>
        </div>
        <div v-if="isDeferred(item)">
          <v-tooltip location="bottom" max-width="320">
            <template #activator="{ props }">
              <v-chip v-bind="props" size="x-small" variant="tonal"
                :color="isDeferralDue(item) ? 'success' : 'warning'" class="mt-1 font-weight-bold">
                {{ isDeferralDue(item) ? "Follow-up due" : `Follow up ${momentDateLabel(item.DeferredUntil)}` }}
              </v-chip>
            </template>
            <span>{{ item.DeferredNote || "The family asked for follow-up on or after this date." }}</span>
          </v-tooltip>
        </div>
        <div v-if="deliveryFailure(item)">
          <v-tooltip location="bottom" max-width="320">
            <template #activator="{ props }">
              <v-chip v-bind="props" size="x-small" variant="tonal" color="error" prepend-icon="mdi-email-alert-outline"
                class="mt-1 font-weight-bold">
                Email bounced
              </v-chip>
            </template>
            <span>
              The email sent for this booking could not be delivered
              ({{ bounceDate(deliveryFailure(item).receivedAt) }}). Check the family's email address or contact
              them another way, then resolve it in Family replies.
            </span>
          </v-tooltip>
        </div>
      </template>

      <template #item.actions="{ item }">
        <div class="row-actions">
          <v-tooltip location="top">
            <template v-slot:activator="{ props }">
              <v-btn v-bind="props" variant="tonal" icon="mdi-calendar-edit-outline" size="small" rounded="lg" color="primary"
                aria-label="Update appointment"
                @click.stop="showDialog(item, 'schedule')"
                :disabled="!allowUpdateCompleted && item.Status === 'Confirmed' && (item.Completed === true || item.Completed === 1)"></v-btn>
            </template>
            <span>Update the current appointment</span>
          </v-tooltip>

          <v-tooltip location="top">
            <template v-slot:activator="{ props }">
              <v-btn v-bind="props" variant="text" icon="mdi-email-outline" size="small" rounded="lg" color="primary"
                aria-label="Email family"
                @click.stop="showDialog(item, 'email')"
                :disabled="!allowUpdateCompleted && item.Status === 'Confirmed' && (item.Completed === true || item.Completed === 1)"></v-btn>
            </template>
            <span>Email the family regarding the current appointment</span>
          </v-tooltip>

          <v-btn v-if="canOfferTimes(item) || offerSummaries[item.id]" class="follow-up-action" variant="text"
            size="small" prepend-icon="mdi-calendar-multiple" color="primary" @click.stop="openOffer(item)">
            <span v-if="offerSummaries[item.id]?.unseen" class="offer-dot" aria-label="New response"></span>
            {{ offerSummaries[item.id] ? "Offered times" : "Offer times" }}
          </v-btn>

          <v-btn v-if="isOpenSchedule(item)" class="follow-up-action" variant="text" size="small"
            prepend-icon="mdi-calendar-clock" :color="isDeferred(item) ? 'warning' : 'primary'"
            @click.stop="openDeferDialog(item)">
            {{ isDeferred(item) ? "Manage follow-up" : "Defer follow-up" }}
          </v-btn>
        </div>
      </template>

      <template #item.data-table-expand="{ internalItem, isExpanded, props }">
        <v-btn v-bind="props" :aria-expanded="isExpanded(internalItem)"
          :aria-label="isExpanded(internalItem) ? 'Hide appointment details' : 'Show appointment details'" />
      </template>

      <template #expanded-row="{ columns, item }">
        <tr>
          <td :colspan="columns.length" class="schedule-details">
            <v-row>
              <v-col cols="12" :md="item.Note ? 7 : 12">
                <div v-for="(appt, idx) in item.Appointments" :key="idx" class="mb-3">
                  <div class="text-subtitle-2 font-weight-bold text-primary">
                    Appt {{ idx + 1 }}: {{ appt.Study?.StudyName || 'Unknown' }} ({{ appt.Study?.StudyType || 'Unknown'
                    }})
                  </div>
                  <div class="text-caption">
                    <strong>E1:</strong> {{ appt.PrimaryExperimenter?.[0]?.Name || 'Not assigned' }}<br>
                    <strong>E2:</strong> {{appt.SecondaryExperimenter?.length ? appt.SecondaryExperimenter.map(e =>
                      e.Name).join(', ') : 'Not assigned' }}
                  </div>
                  <div class="text-caption mt-1"
                    v-if="appt.Study?.StudyType === 'Online' && appt.PrimaryExperimenter?.[0]?.ZoomLink">
                    <a :href="appt.PrimaryExperimenter[0].ZoomLink" target="_blank"
                      class="font-weight-bold text-decoration-none">
                      <v-icon size="small" start>mdi-video</v-icon>Zoom Link
                    </a>
                  </div>
                </div>
              </v-col>

              <v-col cols="12" md="5" v-if="item.Note" class="schedule-note">
                <div class="text-caption font-weight-bold secondary-text mb-1">Schedule Note</div>
                <div class="text-body-2" style="white-space: pre-wrap;">{{ item.Note }}</div>
              </v-col>
            </v-row>
          </td>
        </tr>
      </template>
    </v-data-table>

    <ScheduleTimeOfferDialog v-if="offerTarget" :schedule="offerTarget" @close="closeOffer"
      @changed="onOfferChanged" @book="bookOfferedTime" />

    <scheduleDialog ref="scheduleDialogComponent" :dialog="dialog" :currentSchedule="currentSchedule"
      :dialogType="dialogType" :currentFamily="currentSchedule.Family" :scheduleType="scheduleType"
      @close-dialog="closeDialog" @newAppointment="addAppointment" @deleteCurrentAppointment="deleteCurrentAppointment"
      @newSchedule="addSchedule" @updatedSchedule="updatedSchedule" @completedSchedule="completedSchedule" />

    <DeferredFollowUpDialog v-model="deferDialog" :target="deferTarget"
      @saved="$emit('deferralSaved', $event)" />
  </div>
</template>

<script>
import scheduleDialog from '@/components/scheduleDialog.vue';
import ScheduleTimeOfferDialog from '@/components/ScheduleTimeOfferDialog.vue';
import scheduleOffers from '@/services/scheduleOffers';
import { offerLabel, prioritizeReplies } from "@/utils/offerSummary";
import { refreshOfferBadges } from '@/utils/offerBadges';
import DateDisplay from '@/components/DateDisplay.vue';
import DeferredFollowUpDialog from '@/components/DeferredFollowUpDialog.vue';
import { mapState } from 'pinia';
import { useMainStore } from '@/stores/mainStore';
import moment from 'moment-timezone';
import { deliveryFailures, refreshDeliveryFailures } from '@/utils/deliveryFailures';

export default {
  name: "ScheduleTableNew",
  components: { scheduleDialog, DateDisplay, DeferredFollowUpDialog, ScheduleTimeOfferDialog },
  props: {
    Schedules: Array,
    followUps: Boolean,
    nofItems: { type: [String, Number], default: 10 }
  },
  emits: ["offerClosed", "rowSelected", "updatedSchedule", "deferralSaved", "showFamily"],
  data: () => ({
    dialog: false,
    dialogType: null,
    scheduleType: 'update',
    expandedRows: [],
    currentSchedule: {
      FK_Family: 1, Family: { NamePrimary: "" }, Note: "",
      Appointments: [{ FK_Family: 1, Study: { EmailTemplate: "", Lab: { PI: "" } }, Family: { NamePrimary: "" }, Child: { Name: "" } }],
    },
    headers: [
      { title: "Study time", key: "AppointmentTime", width: "9.5rem" },
      { title: "Participant and study", key: "participantInfo" },
      { title: "Status", key: "Status", width: "9rem", cellProps: { class: "schedule-cell-centered" } },
      { title: "Actions", key: "actions", sortable: false, width: "10rem", cellProps: { class: "schedule-cell-centered" } },
      { key: "data-table-expand", width: "2.75rem" },
    ],
    // Availability deferral
    deferDialog: false,
    deferTarget: null,
    offerTarget: null,
    offerSummaries: {},
    summaryRequest: 0,
  }),
  computed: {
    ...mapState(useMainStore, ['labSettings', 'timeZone', 'lab', 'labName', 'trainingMode']),
    displaySchedules() {
      return this.followUps ? prioritizeReplies(this.Schedules || [], this.offerSummaries) : this.Schedules;
    },
    allowUpdateCompleted() {
      return this.labSettings?.allowUpdateCompleted === true;
    },
  },
  watch: {
    lab: { handler() { refreshDeliveryFailures(this.lab, this.trainingMode); }, immediate: true },
    trainingMode() { refreshDeliveryFailures(this.lab, this.trainingMode); },
    Schedules: { handler() { this.refreshOfferSummaries(); }, immediate: true },
  },
  methods: {
    offerLabel,
    deliveryFailure(item) {
      return String(deliveryFailures.lab) === String(this.lab) ? deliveryFailures.bySchedule[item.id] : null;
    },

    formatChildAge(child, appointmentTime) {
      if (!child?.DoB) return 'Age unavailable';

      const birthDate = moment.utc(child.DoB, 'YYYY-MM-DD', true);
      const referenceDate = moment(appointmentTime || undefined).tz(this.timeZone || 'America/Toronto');
      const referenceDay = moment.utc(referenceDate.format('YYYY-MM-DD'), 'YYYY-MM-DD', true);
      if (!birthDate.isValid() || !referenceDay.isValid() || referenceDay.isBefore(birthDate)) {
        return 'Age unavailable';
      }

      const totalMonths = referenceDay.diff(birthDate, 'months');
      const years = Math.floor(totalMonths / 12);
      const months = totalMonths % 12;
      const age = years ? `${years}y ${months}m` : months ? `${months}m` : '<1m';
      return appointmentTime ? `${age} at study` : age;
    },

    studyLabName(study) {
      const labId = study?.Lab?.id ?? study?.FK_Lab;
      const currentLabName = labId != null && String(labId) === String(this.lab) ? this.labName : null;
      return study?.Lab?.LabName || currentLabName || 'Lab name unavailable';
    },

    isOpenSchedule(item) {
      return ["TBD", "Rescheduling"].includes(item.Status)
        && !(item.Completed === true || Number(item.Completed) === 1);
    },
    // Offer times: open TBD, Rescheduling or No Show schedules, and TBD schedules
    // the stale job closed (docs/google-forms-time-slot-offers-plan.md).
    canOfferTimes(item) {
      const completed = item.Completed === true || Number(item.Completed) === 1;
      return this.isOpenSchedule(item) || (item.Status === "No Show" && !completed) || (item.Status === "Rejected" &&
        item.ClosedBy === "auto-completion" && item.StatusBeforeClosure === "TBD");
    },
    openOffer(item) {
      this.offerTarget = item;
    },
    closeOffer() {
      this.$emit("offerClosed");
      this.offerTarget = null;
      this.refreshOfferSummaries();
    },
    onOfferChanged(scheduleStatus) {
      // Saving an offer, or a response, can reopen a schedule closed as stale.
      const item = this.offerTarget;
      if (item && scheduleStatus && item.Status !== scheduleStatus) {
        Object.assign(item, { Status: scheduleStatus, Completed: 0, ClosedBy: null, ClosedAt: null, StatusBeforeClosure: null });
      }
      this.refreshOfferSummaries();
    },
    async refreshOfferSummaries(refreshBadges = true) {
      const request = ++this.summaryRequest;
      const ids = (this.Schedules || []).map((item) => item.id).filter(Boolean);
      if (!ids.length) {
        this.offerSummaries = {};
        return;
      }
      try {
        const { data } = await scheduleOffers.summaries(ids);
        if (request !== this.summaryRequest) return;
        this.offerSummaries = data || {};
      } catch {
        // The table still works without offer status.
      }
      if (refreshBadges) refreshOfferBadges();
    },
    bookOfferedTime({ schedule, start, offerId, slotId }) {
      this.offerTarget = null;
      this.showDialog({ ...schedule, offerBooking: { scheduleId: schedule.id, offerId, slotId, start } }, "schedule");
    },
    isDeferred(item) {
      return this.isOpenSchedule(item) && !!item.DeferredUntil;
    },
    bounceDate(time) {
      return moment(time).tz(this.timeZone || "America/Toronto").format("MMM D, h:mm A");
    },
    momentDateLabel(day) {
      return moment.utc(day, "YYYY-MM-DD").format("MMM D");
    },
    availabilityDate() {
      return moment.tz(this.timeZone || "America/Toronto").format("YYYY-MM-DD");
    },
    isDeferralDue(item) {
      return this.isDeferred(item) && item.DeferredUntil <= this.availabilityDate();
    },
    openDeferDialog(item) {
      this.deferTarget = item;
      this.deferDialog = true;
    },

    showDialog(item, dialogType) {
      this.currentSchedule = item;
      this.dialogType = dialogType;
      this.dialog = true;
      this.$nextTick(() => {
        if (this.$refs.scheduleDialogComponent) {
          this.$refs.scheduleDialogComponent.initiateVariables(this.dialogType);
        }
      });
    },

    PhoneFormated(Phone) {
      if (!Phone) return "N/A";
      let cleaned = ("" + Phone).replace(/\D/g, "");
      let match = cleaned.match(/^(\d{3})(\d{3})(\d{4})$/);
      return match ? `(${match[1]}) ${match[2]}-${match[3]}` : Phone;
    },

    copyToClipboard(text) {
      if (!text) return;
      navigator.clipboard.writeText(text).catch(() => {
        const el = document.createElement('textarea');
        el.value = text;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      });
    },

    getColor(status, completed) {
      switch (status) {
        case "Completed":
          return "#002B4D"; // very dark blue
        case "Confirmed":
          return completed ? "#002B4D" : "#004D8C"; // dark blue
        case "TBD":
          return "#003D33"; // dark teal
        case "Rescheduling":
          return "#424900"; // dark olive
        case "No Show":
          return "#8C2900"; // dark burnt orange
        case "Cancelled":
          return "#941F00"; // dark rust red
        case "Rejected":
          return "#1C272C"; // очень dark grey-blue
        default:
          return "#263238"; // dark grey fallback
      }
    },

    rowSelected(event, { item }) {
      if (item) {
        this.$emit("rowSelected", item.Family, this.Schedules.indexOf(item));
        this.toggleExpand(item);
      }
    },

    toggleExpand(item) {
      const index = this.expandedRows.indexOf(item.id);
      if (index === -1) this.expandedRows.push(item.id);
      else this.expandedRows.splice(index, 1);
    },

    closeDialog() {
      this.dialog = false;
      this.dialogType = null;
    },

    addAppointment(appointment) { if (this.currentSchedule.Appointments) this.currentSchedule.Appointments.push(appointment); },
    deleteCurrentAppointment(index) { if (this.currentSchedule.Appointments) this.currentSchedule.Appointments.splice(index, 1); },
    addSchedule(schedule) { this.$emit("updatedSchedule", schedule); },
    updatedSchedule(schedule) { this.$emit("updatedSchedule", schedule); },
    completedSchedule(schedule) { this.$emit("updatedSchedule", schedule); }
  }
};
</script>

<style scoped>
.schedule-table {
  --schedule-ink: #17283e;
  --schedule-muted: #4b5e74;
  --schedule-rule: #dce5ef;
  --schedule-soft: #f2f6fb;
  --schedule-hover: #edf4fd;
  color: var(--schedule-ink);
}

.schedule-table :deep(table) {
  min-width: 42rem;
  table-layout: fixed;
}

.schedule-table :deep(.v-data-table__tr > td) {
  padding-block: 0.625rem;
  vertical-align: top;
  border-bottom: 1px solid var(--schedule-rule);
}

.schedule-table :deep(.v-data-table__tr > td.schedule-cell-centered) {
  vertical-align: middle;
}

.schedule-table :deep(.v-data-table__tr > td:last-child),
.schedule-table :deep(thead th:last-child) {
  padding-inline: 0.25rem;
}

.schedule-table :deep(tbody tr.v-data-table__tr:hover) {
  background-color: var(--schedule-hover) !important;
}

.offer-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-inline-end: 6px;
  border-radius: 50%;
  background: rgb(var(--v-theme-error));
}

.study-time {
  padding-inline-start: 0.625rem;
  border-inline-start: 2px solid var(--schedule-rule);
}

.participant {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.625rem 1rem;
  overflow-wrap: anywhere;
}

.participant-family {
  flex: 1 1 12rem;
  min-width: 0;
}

.participant-studies {
  flex: 0 1 clamp(13rem, 40%, 22rem);
  min-width: 0;
}

.study-contact-line {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.study-contact-line .v-btn {
  flex-shrink: 0;
}

.study-contact a {
  color: rgb(var(--v-theme-primary));
}

.lab-name {
  font-size: 0.8125rem;
  font-weight: 650;
}

.study-line,
.family-line,
.contact-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 0.625rem;
}

.study-line + .study-line,
.study-details + .study-details {
  margin-top: 0.25rem;
}

.child-name {
  font-size: 1.125rem;
  line-height: 1.25;
}

.study-name {
  color: rgb(var(--v-theme-primary));
  font-size: 1.125rem;
  font-weight: 700;
  line-height: 1.25;
}

.family-line,
.contact-line {
  padding-inline-start: 0.75rem;
}

.family-line {
  align-items: center;
  margin-top: 0.25rem;
}

.family-controls {
  display: inline-flex;
  align-items: center;
  gap: 0.125rem;
  color: var(--schedule-muted);
  font-size: 0.75rem;
  white-space: nowrap;
}

.contact-line {
  column-gap: 1rem;
}

.secondary-text {
  color: var(--schedule-muted);
  font-size: 0.8125rem;
}

.row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.125rem 0.375rem;
}

.follow-up-action {
  padding-inline: 0.25rem;
  letter-spacing: normal;
  text-transform: none;
}

.schedule-table :deep(.v-table__wrapper > table > tbody > tr > .schedule-details) {
  padding: 0.875rem 1.75rem;
  background: var(--schedule-soft);
}

.schedule-note {
  border-inline-start: 1px solid var(--schedule-rule);
  overflow-wrap: anywhere;
}

.schedule-table :deep(button:focus-visible),
.schedule-table :deep(a:focus-visible) {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 1px;
}
@media (max-width: 599px) {
  .schedule-table :deep(table) {
    min-width: 0;
  }

  .schedule-table :deep(.v-data-table__tr--mobile > td) {
    grid-template-columns: minmax(0, 1fr);
    padding: 0.375rem 1rem;
  }

  .schedule-table :deep(.v-data-table__td-title) {
    display: none;
  }

  .schedule-table :deep(.v-data-table__td-value) {
    text-align: start;
  }

  .schedule-table :deep(.v-data-table__tr--mobile > td:last-child) {
    justify-items: end;
    padding-inline: 1rem;
  }
}
</style>
