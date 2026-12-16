<template>
  <!-- Children who had an earlier appointment for the selected study and are
       now closed out of recruitment for it. Each row's status button opens the
       review dialog, which adds the child to recruitment or books directly. -->
  <v-dialog :model-value="modelValue" @update:model-value="$emit('update:modelValue', $event)" max-width="1100" scrollable>
    <v-card class="ds-card" variant="flat">
      <v-card-title class="d-flex align-center py-4 ds-header-gradient">
        <v-icon class="mr-2">mdi-account-reactivate</v-icon>
        Revisit families · {{ study?.StudyName }}
        <v-spacer></v-spacer>
        <v-btn size="small" variant="outlined" class="guide-btn mr-2" prepend-icon="mdi-help-circle-outline"
          @click="openGuide">Guide</v-btn>
        <v-btn icon="mdi-close" variant="text" density="comfortable" @click="$emit('update:modelValue', false)"></v-btn>
      </v-card-title>

      <v-tabs v-model="tab">
        <v-tab value="revisit">Revisit candidates</v-tab>
        <v-tab value="deferred">
          Deferred follow-ups{{ deferredSummary ? ` (${$countLabel(deferredSummary.families, "family", "families")})` : "" }}
          <v-badge v-if="deferredSummary?.due" dot inline color="error" class="ml-1"></v-badge>
        </v-tab>
      </v-tabs>
      <!-- One scroll area for both tabs (the dialog height change is animated app-wide). -->
      <v-card-text class="pt-4">
        <div v-if="modelValue && tab === 'deferred' && study?.id">
          <DeferredFollowUps :study-id="study.id" @summary="$emit('deferred-summary', $event)" />
        </div>
        <div v-show="tab === 'revisit'">
        <div class="d-flex align-center flex-wrap mb-3" style="gap: 12px;">
          <v-select
            v-model="outcome"
            :disabled="reviewOpen"
            :items="outcomeOptions"
            label="Earlier outcome"
            variant="outlined"
            density="compact"
            hide-details
            style="max-width: 260px;"
          ></v-select>
          <span class="text-body-2 text-medium-emphasis">
            Children whose schedules for this study are closed and who did not take part.
          </span>
        </div>

        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>

        <v-data-table-server
          :headers="headers"
          :items="candidates"
          :items-length="total"
          :loading="loading"
          :items-per-page="itemsPerPage"
          :page="page"
          :items-per-page-options="[10, 25, 50]"
          item-value="child.id"
          density="comfortable"
          hover
          no-data-text="No children match this filter."
          @update:options="onOptions"
        >
          <template #item.child="{ item }">
            <div class="font-weight-medium">{{ item.child.Name || '—' }}</div>
            <div class="text-caption text-medium-emphasis">{{ ageLabel(item.child) }}</div>
          </template>
          <template #item.family="{ item }">
            {{ item.family?.NamePrimary || '—' }}
            <span class="text-caption text-medium-emphasis">· ID {{ item.family?.id }}</span>
          </template>
          <template #item.created="{ item }">
            {{ formatDate(item.lastSchedule.createdAt) }}
          </template>
          <template #item.outcome="{ item }">
            <v-chip :color="outcomeColor(item.outcome)" size="small" variant="tonal">{{ item.label }}</v-chip>
          </template>
          <template #item.status="{ item }">
            <!-- One button per row: it states the child's standing and opens the review dialog. -->
            <v-tooltip v-if="item.blockers.length" location="top" max-width="320">
              <template #activator="{ props }">
                <v-chip v-bind="props" color="warning" size="small" variant="tonal" prepend-icon="mdi-alert-outline"
                  :disabled="loading" @click="openReview(item)">
                  {{ item.blockers.length === 1 ? item.blockers[0] : $countLabel(item.blockers.length, "blocker") }}
                </v-chip>
              </template>
              <div v-for="blocker in item.blockers" :key="blocker">{{ blocker }}</div>
            </v-tooltip>
            <v-chip v-else-if="canBook(item)" color="success" size="small" variant="flat"
              append-icon="mdi-calendar-plus" :disabled="loading" @click="openReview(item)">
              {{ approvalRequired ? 'Approved' : 'Eligible' }} · Book
            </v-chip>
            <v-chip v-else color="warning" size="small" variant="tonal" append-icon="mdi-chevron-right"
              :disabled="loading" @click="openReview(item)">Approval required</v-chip>
          </template>
        </v-data-table-server>
        </div>
      </v-card-text>
    </v-card>

    <v-dialog v-model="guideOpen" aria-label="Revisit families guide" max-width="1040">
      <v-card>
        <v-card-title class="d-flex align-center">
          Revisit families guide
          <v-spacer />
          <v-btn icon="mdi-close" aria-label="Close guide" variant="text" @click="guideOpen = false" />
        </v-card-title>
        <iframe v-if="guideOpen" :src="guideUrl" title="Revisit families and deferred follow-ups guide"
          class="guide-frame" sandbox />
      </v-card>
    </v-dialog>

    <ReengagementReviewDialog
      v-model="reviewOpen"
      :candidate="selected"
      :study="study"
      :can-approve="canApprove"
      :approval-required="approvalRequired"
      @changed="load"
      @recruit="onRecruit"
    />
  </v-dialog>
</template>

<script>
import moment from "moment-timezone";
import reengagementService from "@/services/reengagement";
import DeferredFollowUps from "@/components/DeferredFollowUps.vue";
import ReengagementReviewDialog from "@/components/ReengagementReviewDialog.vue";
import { useMainStore } from "@/stores/mainStore";

export default {
  name: "RevisitFamiliesDialog",
  components: { ReengagementReviewDialog, DeferredFollowUps },
  props: {
    modelValue: Boolean,
    study: Object,
    // { families, due } for the selected study's deferred follow-up queue (owned by the Schedule page).
    deferredSummary: Object,
  },
  emits: ["update:modelValue", "recruit"],
  setup() {
    return { store: useMainStore() };
  },
  data() {
    return {
      tab: "revisit",
      guideOpen: false,
      guideWindow: null,
      outcome: "",
      requestVersion: 0,
      outcomeOptions: [
        { title: "No response recorded", value: "no-response" },
        { title: "Deferred — lapsed", value: "deferred" },
        { title: "Declined", value: "declined" },
        { title: "Other outcomes", value: "other" },
        { title: "Unknown (historical)", value: "unknown" },
        { title: "All", value: "" },
      ],
      headers: [
        { title: "Child", key: "child", sortable: false },
        { title: "Parent · Family ID", key: "family", sortable: false },
        { title: "Schedule created", key: "created", sortable: false },
        { title: "Outcome", key: "outcome", sortable: false },
        { title: "Re-engagement", key: "status", sortable: false },
      ],
      candidates: [],
      total: 0,
      page: 1,
      itemsPerPage: 10,
      loading: false,
      error: "",
      canApprove: false,
      approvalRequired: true,
      selected: null,
      reviewOpen: false,
    };
  },
  computed: {
    // Served from client/public, so it works under any deploy base path.
    guideUrl() {
      return `${import.meta.env.BASE_URL}guides/revisit-families-guide.html#${this.tab === "deferred" ? "deferred" : "revisit"}`;
    },
  },
  watch: {
    modelValue(open) {
      if (open) {
        // Due follow-ups are what the red dot on the button points at: show them first.
        this.tab = this.deferredSummary?.due ? "deferred" : "revisit";
        this.page = 1;
        this.load();
      } else {
        this.guideOpen = false;
        this.requestVersion++;
        this.candidates = [];
        this.total = 0;
        this.reviewOpen = false;
        this.selected = null;
      }
    },
    outcome() {
      this.page = 1;
      this.load();
    },
    "study.id"() {
      if (this.modelValue) {
        this.selected = null;
        this.reviewOpen = false;
        this.candidates = [];
        this.page = 1;
        this.load();
      }
    },
  },
  methods: {
    openGuide() {
      const url = new URL(this.guideUrl, window.location.href).href;
      try {
        const guide = this.guideWindow && !this.guideWindow.closed
          ? this.guideWindow
          : window.open("", "_blank", "popup,width=1040,height=780,resizable=yes,scrollbars=yes");
        if (guide) {
          guide.opener = null;
          if (guide.location.href !== url) guide.location.replace(url);
          guide.focus();
          this.guideWindow = guide;
          return;
        }
      } catch {
        this.guideWindow = null;
      }
      this.guideOpen = true;
    },
    async load() {
      if (!this.modelValue || !this.study?.id) return;
      const version = ++this.requestVersion;
      this.loading = true;
      this.error = "";
      try {
        const { data } = await reengagementService.candidates({
          study: this.study.id,
          outcome: this.outcome || undefined,
          limit: this.itemsPerPage,
          offset: (this.page - 1) * this.itemsPerPage,
          trainingMode: this.store.trainingMode,
        });
        if (version !== this.requestVersion) return;
        this.candidates = data.candidates || [];
        this.total = data.pagination?.total || 0;
        this.canApprove = !!data.canApprove;
        this.approvalRequired = data.approvalRequired !== false;
        // Keep an open review in step with the refreshed row.
        if (this.selected) {
          this.selected = this.candidates.find((row) => row.child.id === this.selected.child.id) || null;
          if (!this.selected) this.reviewOpen = false;
        }
      } catch (error) {
        if (version !== this.requestVersion) return;
        this.error = error.response?.data?.error?.message || error.response?.data?.message || "Could not load the list.";
        this.candidates = [];
        this.total = 0;
      } finally {
        if (version === this.requestVersion) this.loading = false;
      }
    },
    onOptions({ page, itemsPerPage }) {
      const changed = page !== this.page || itemsPerPage !== this.itemsPerPage;
      this.page = page;
      this.itemsPerPage = itemsPerPage;
      if (changed) this.load();
    },
    openReview(row) {
      this.selected = row;
      this.reviewOpen = true;
    },
    // Bookable when the child is eligible and, if the lab requires approval,
    // already approved. The server rechecks all of this.
    canBook(row) {
      return !row.blockers.length && (!this.approvalRequired || !!row.activeException);
    },
    onRecruit(payload) {
      if (!this.modelValue || Number(this.study.id) !== Number(payload.studyId)) return;
      this.$emit("recruit", { ...payload, trainingMode: this.store.trainingMode });
      this.$emit("update:modelValue", false);
    },
    formatDate(value) {
      return value ? moment(value).format("YYYY-MM-DD") : "—";
    },
    ageLabel(child) {
      if (!child.DoB) return "No date of birth";
      const months = moment().diff(moment(child.DoB), "days") / 30.5;
      return this.$countLabel(months.toFixed(1), "month");
    },
    outcomeColor(outcome) {
      return { "no-response": "primary", deferred: "warning", declined: "error", unknown: "grey" }[outcome] || "secondary";
    },
  },
};
</script>

<style scoped>
/* On the gradient header (which forces white text): a light, outlined pill. */
.guide-btn {
  background: rgba(255, 255, 255, 0.16);
  border-color: rgba(255, 255, 255, 0.7) !important;
  font-weight: 600;
}
.guide-btn:hover {
  background: rgba(255, 255, 255, 0.28);
}
.guide-frame {
  display: block;
  width: 100%;
  height: min(75dvh, 780px);
  border: 0;
  background: #fff;
}
</style>
