<template>
  <p class="text-body-2 text-medium-emphasis mb-3">
    Families who said they can't take part right now but could later. Their invitation stays open and the family
    stays with your lab until the follow-up date. Rows marked <strong>Due</strong> have reached that date: contact
    the family, then <strong>Book</strong> the visit, or use <strong>Manage</strong> to change the date or mark the
    follow-up attempted (which stops the daily reminder emails).
  </p>
  <v-alert v-if="error" type="error" variant="tonal" class="mb-3">{{ error }}</v-alert>
  <v-data-table-server :headers="headers" :items="rows" :items-length="total" :loading="loading"
    :page="page" :items-per-page="limit" :items-per-page-options="[10, 25, 50]"
    no-data-text="No deferred follow-ups for this study." @update:options="onOptions">
    <template #item.family="{ item }">
      <div class="font-weight-medium">{{ item.Family.NamePrimary || "—" }}</div>
      <div class="text-caption">Family {{ item.Family.id }}</div>
      <div v-if="item.Family.NoMoreContact" class="text-caption">Do not contact</div>
      <div v-else-if="item.Family.NextContactDate > today" class="text-caption">
        Contact on or after {{ item.Family.NextContactDate }}
      </div>
      <div v-else-if="item.DeferredUntil <= today" class="text-caption">
        {{ [item.Family.Email, item.Family.Phone].filter(Boolean).join(" · ") }}
      </div>
    </template>
    <template #item.DeferredUntil="{ item }">
      <v-chip v-if="item.DeferredUntil <= today" color="warning" variant="tonal" size="small">Due</v-chip>
      <div>{{ item.DeferredUntil }}</div>
    </template>
    <template #item.owner="{ item }">{{ item.Personnel?.Name || "Unassigned" }}</template>
    <template #item.DeferredNote="{ item }">
      <div class="text-wrap">{{ item.DeferredNote || "—" }}</div>
    </template>
    <template #item.actions="{ item }">
      <div class="d-flex flex-nowrap" style="gap: 6px;">
        <v-btn color="primary" variant="flat" size="small" prepend-icon="mdi-calendar-plus"
          :loading="opening === item.id" :disabled="!!opening || !!item.Family.NoMoreContact"
          @click="book(item)">Book</v-btn>
        <v-btn variant="tonal" size="small" :disabled="!!opening" @click="target = item; editing = true">Manage</v-btn>
      </div>
    </template>
  </v-data-table-server>
  <DeferredFollowUpDialog v-model="editing" :target="target" @saved="saved" />
  <!-- Book the same open invitation: booking clears the deferral server-side. -->
  <scheduleDialog v-if="bookingSchedule" ref="bookingDialog" :dialog="booking" :currentSchedule="bookingSchedule"
    dialogType="schedule" scheduleType="update" :currentFamily="bookingSchedule.Family"
    @close-dialog="closeBooking" @updatedSchedule="booked" @completedSchedule="booked" @newSchedule="booked"
    @newAppointment="(app) => bookingSchedule.Appointments.push(app)"
    @deleteCurrentAppointment="(index) => bookingSchedule.Appointments.splice(index, 1)" />
</template>

<script>
import DeferredFollowUpDialog from "@/components/DeferredFollowUpDialog.vue";
import scheduleDialog from "@/components/scheduleDialog.vue";
import schedule from "@/services/schedule";
import { useMainStore } from "@/stores/mainStore";

export default {
  components: { DeferredFollowUpDialog, scheduleDialog },
  props: { studyId: { type: [Number, String], required: true } },
  emits: ["summary"],
  setup() {
    return { store: useMainStore() };
  },
  data: () => ({
    headers: [
      { title: "Family", key: "family", sortable: false },
      { title: "Follow-up date", key: "DeferredUntil", sortable: false },
      { title: "Researcher", key: "owner", sortable: false },
      { title: "Note", key: "DeferredNote", sortable: false },
      { title: "Actions", key: "actions", sortable: false },
    ],
    rows: [], today: "", total: 0, page: 1, limit: 10,
    target: null, editing: false, loading: false, error: "", requestVersion: 0,
    opening: null, booking: false, bookingSchedule: null,
  }),
  watch: {
    studyId() {
      this.rows = [];
      this.total = 0;
      this.page = 1;
      this.editing = false;
      this.load();
    },
  },
  methods: {
    onOptions({ page, itemsPerPage }) {
      this.page = page;
      this.limit = itemsPerPage;
      this.load();
    },
    async load() {
      const version = ++this.requestVersion;
      this.loading = true;
      this.error = "";
      try {
        const { data } = await schedule.deferredFollowUps({
          study: this.studyId,
          trainingMode: this.store.trainingMode,
          limit: this.limit,
          offset: (this.page - 1) * this.limit,
        });
        if (version !== this.requestVersion) return;
        this.rows = data.schedules;
        this.today = data.today;
        this.total = data.pagination.total;
        if (data.summary) this.$emit("summary", data.summary);
        if (!this.rows.length && this.page > 1) {
          this.page = Math.max(1, Math.ceil(this.total / this.limit));
          await this.load();
        }
      } catch (error) {
        if (version === this.requestVersion) {
          this.rows = [];
          this.error = error.response?.data?.message || "Could not load deferred follow-ups.";
        }
      } finally {
        if (version === this.requestVersion) this.loading = false;
      }
    },
    // Load the full schedule (appointments, children, family) the booking dialog needs.
    async book(item) {
      if (this.opening) return;
      this.opening = item.id;
      this.error = "";
      try {
        const { data } = await schedule.search({ id: item.id, trainingMode: this.store.trainingMode, limit: 1 });
        const full = data.schedules?.find((row) => row.id === item.id);
        if (!full || full.Completed || !["TBD", "Rescheduling"].includes(full.Status)) {
          this.error = "This invitation is no longer open. The list has been refreshed.";
          this.load();
          return;
        }
        this.bookingSchedule = full;
        this.booking = true;
        this.$nextTick(() => this.$refs.bookingDialog?.initiateVariables("schedule"));
      } catch (error) {
        this.error = error.response?.data?.message || "Could not open the schedule.";
      } finally {
        this.opening = null;
      }
    },
    closeBooking() {
      this.booking = false;
      this.load();
    },
    booked() {
      this.load();
    },
    saved(item) {
      if (!item.DeferredUntil) this.rows = this.rows.filter(({ id }) => id !== item.id);
      this.load();
    },
  },
};
</script>
