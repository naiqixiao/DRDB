<template>
  <v-container fluid>
    <v-overlay :model-value="store.loadingStatus" persistent class="align-center justify-center">
      <div class="text-center text-white" role="status" aria-live="polite">
        <v-progress-circular indeterminate size="48" class="mb-4"></v-progress-circular>
        <div>Loading appointments...</div>
      </div>
    </v-overlay>

    <div v-if="store.trainingMode" class="mb-3 d-flex flex-wrap align-center ga-3">
      <PracticeCalendar editable @open-appointment="openScheduleDialog" />
      <span class="text-body-2">Check reservations and tentative holds in the practice room.</span>
    </div>
    <AlertBanner v-else :showAdminEmail="true" />
    <v-alert v-if="replyCheckUnsupported && !replyCheckFailed" type="info" density="compact" class="mb-3">
      Follow-ups shows saved replies. Update the server to check Google Forms directly from this page.
    </v-alert>
    <v-alert v-if="replyCheckFailed" type="warning" density="compact" class="mb-3">
      Some family replies could not be refreshed. Follow-ups may be out of date. We’ll retry in five minutes.
    </v-alert>
    <ConfirmDlg ref="confirmD" />
    <FamilyEmailReplies ref="familyReplies" :appointment-open="scheduleDialogVisible" @open-appointment="openScheduleDialog" />
    <FamilyTexts @open-appointment="openScheduleDialog" />
    <v-alert v-if="offerBadges.count > 0" type="info" variant="tonal" density="compact" border="start"
      class="mb-4" icon="mdi-calendar-multiple">
      <div class="d-flex align-center flex-wrap" style="gap: 8px">
        <span>{{ offerBadges.count === 1 ? 'A family responded' : `${offerBadges.count} families responded` }}
          to times you offered.</span>
        <v-spacer />
        <v-btn size="small" variant="flat" color="primary" @click="showOfferResponses(offerBadges.scheduleIds)">
          Show {{ offerBadges.count === 1 ? 'it' : 'them' }}</v-btn>
      </div>
    </v-alert>

    <!-- SECTION 1: Upcoming Appointments (Collapsible) -->
    <v-card class="ds-card mb-6" variant="flat">
      <v-toolbar color="transparent" density="compact" class="px-2" style="cursor: pointer" @click="upcomingExpanded = !upcomingExpanded">
        <v-icon class="mr-2" color="primary">mdi-calendar-clock</v-icon>
        <span class="text-subtitle-1 font-weight-bold" style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))">
          Upcoming Appointments
        </span>
        <v-btn
          icon="mdi-refresh"
          variant="text"
          size="small"
          @click.stop="upcomingExpanded = true; refreshUpcoming()"
          class="ml-1"
        ></v-btn>
        <v-spacer></v-spacer>
        <v-btn
          :icon="upcomingExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
          variant="text"
          size="small"
          aria-label="Upcoming Appointments"
          :aria-expanded="upcomingExpanded"
        ></v-btn>
      </v-toolbar>
      <v-expand-transition>
        <div v-show="upcomingExpanded">
          <v-divider></v-divider>
          <v-card-text class="pt-3 pb-4">
            <UpcomingAppointments
              ref="upcomingRef"
              layout="horizontal"
              @selectSchedule="onSelectUpcoming"
              @showFamily="openFamilyDialog"
              @updateSchedule="openScheduleDialog"
            />
          </v-card-text>
        </div>
      </v-expand-transition>
    </v-card>

    <!-- SECTION 2: Search Appointments: quick searches first, full filters in a side panel -->
    <v-card class="ds-card mb-6" variant="flat" @focusin="upcomingExpanded = false">
      <v-toolbar color="transparent" density="compact" class="px-2">
        <v-icon class="mr-2" color="primary">mdi-magnify</v-icon>
        <span class="text-subtitle-1 font-weight-bold" style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))">
          Search Appointments
        </span>
      </v-toolbar>
      <v-divider></v-divider>
      <v-card-text class="py-3">
        <div class="d-flex flex-wrap align-center" style="gap: 8px;">
          <v-btn variant="tonal" color="primary" prepend-icon="mdi-calendar-today"
            :active="scheduleResultsMode === 'today'" @click="studiesInaPeriod('today')">Today</v-btn>
          <v-btn variant="tonal" color="primary" prepend-icon="mdi-calendar-arrow-right"
            :active="scheduleResultsMode === 'tomorrow'" @click="studiesInaPeriod('tomorrow')">Tomorrow</v-btn>
          <v-btn variant="tonal" color="primary" prepend-icon="mdi-calendar-range"
            :active="scheduleResultsMode === 'thisWeek'" @click="studiesInaPeriod('thisWeek')">This week</v-btn>
          <v-btn variant="tonal" color="secondary" prepend-icon="mdi-phone-clock"
            :active="scheduleResultsMode === 'followups'" @click="followupSearch"
            :aria-label="followUpResponses ? `Follow-ups, ${followUpResponses} pending family responses first` : 'Follow-ups'">
            Follow-ups
            <span v-if="followUpResponses" class="reply-count bg-red-darken-2 ms-2 rounded-pill" aria-live="polite">{{ followUpResponses }}</span>
          </v-btn>

          <v-spacer></v-spacer>

          <v-btn variant="outlined" color="primary" prepend-icon="mdi-tune-variant"
            aria-haspopup="dialog" :aria-expanded="advancedSearchOpen" @click="advancedSearchOpen = true">
            Advanced search
          </v-btn>
        </div>
        <div class="text-caption text-medium-emphasis mt-2">
          Find a family, study, status or date range with <strong>Advanced search</strong>.
        </div>
      </v-card-text>
    </v-card>

    <!-- Advanced search: slides in from the right so results stay visible -->
    <v-navigation-drawer v-model="advancedSearchOpen" location="right" temporary width="420"
      aria-label="Advanced search">
      <v-form @submit.prevent="searchSchedule">
        <v-toolbar color="transparent" density="compact" class="px-2">
          <v-icon class="mr-2" color="primary">mdi-tune-variant</v-icon>
          <span class="text-subtitle-1 font-weight-bold" style="color: rgb(var(--v-theme-primary))">Advanced search</span>
          <v-spacer></v-spacer>
          <v-btn icon="mdi-close" variant="text" size="small" aria-label="Close advanced search"
            @click="advancedSearchOpen = false"></v-btn>
        </v-toolbar>
        <v-divider></v-divider>

        <div class="pa-4 pb-2">
          <div class="search-group-label">Family</div>
          <v-row dense>
            <v-col v-for="item in searchingFields" :key="item.field" :cols="item.cols">
              <v-text-field v-model="queryString[item.field]" :label="item.label" :type="item.type || 'text'"
                :autofocus="item.field === 'NamePrimary'" bg-color="textbackground" hide-details clearable
                variant="outlined" density="compact"></v-text-field>
            </v-col>
          </v-row>

          <div class="search-group-label mt-5">Study and status</div>
          <v-select v-model="queryString.StudyName" :items="store.studies" item-value="id" item-title="StudyName"
            label="Study" multiple chips closable-chips clearable bg-color="textbackground" hide-details
            variant="outlined" density="compact" class="mb-2"></v-select>
          <v-select v-model="queryString.Status" :items="Status" label="Status" multiple chips closable-chips
            clearable bg-color="textbackground" hide-details variant="outlined" density="compact"></v-select>

          <div class="search-group-label mt-5">Appointment date</div>
          <v-row dense>
            <v-col cols="6">
              <v-menu v-model="dateMenuAfter" :close-on-content-click="false" location="bottom start">
                <template v-slot:activator="{ props: menuProps }">
                  <v-text-field ref="textfieldAfter" v-model="queryString.AppointmentTimeAfter" label="From"
                    placeholder="YYYY-MM-DD" bg-color="textbackground" hide-details clearable variant="outlined"
                    density="compact">
                    <template v-slot:append-inner>
                      <v-icon v-bind="menuProps" style="cursor:pointer" aria-label="Pick start date">mdi-calendar</v-icon>
                    </template>
                  </v-text-field>
                </template>
                <v-date-picker v-model="datePickerAfter" @update:model-value="onDatePickerAfter" hide-header
                  show-adjacent-months></v-date-picker>
              </v-menu>
            </v-col>
            <v-col cols="6">
              <v-menu v-model="dateMenuBefore" :close-on-content-click="false" location="bottom end">
                <template v-slot:activator="{ props: menuProps }">
                  <v-text-field ref="textfieldBefore" v-model="queryString.AppointmentTimeBefore" label="To"
                    placeholder="YYYY-MM-DD" bg-color="textbackground" hide-details clearable variant="outlined"
                    density="compact">
                    <template v-slot:append-inner>
                      <v-icon v-bind="menuProps" style="cursor:pointer" aria-label="Pick end date">mdi-calendar</v-icon>
                    </template>
                  </v-text-field>
                </template>
                <v-date-picker v-model="datePickerBefore" @update:model-value="onDatePickerBefore" hide-header
                  show-adjacent-months></v-date-picker>
              </v-menu>
            </v-col>
          </v-row>
          <div class="text-caption text-medium-emphasis mt-4">
            Results match every filter you fill in. Press Enter in any field to search.
          </div>
        </div>

        <!-- Actions follow the fields (not pinned to the bottom, where the parking button sits). -->
        <div class="d-flex align-center px-4 pb-4" style="gap: 8px;">
          <v-btn variant="text" :disabled="isSearchDisabled" @click="resetScheduleSearchForm">Clear all</v-btn>
          <v-spacer></v-spacer>
          <v-btn type="submit" color="primary" variant="flat" prepend-icon="mdi-magnify" :disabled="isSearchDisabled">
            Search{{ activeFilterCount ? ` (${activeFilterCount})` : '' }}
          </v-btn>
        </div>
      </v-form>
    </v-navigation-drawer>

    <!-- RESULTS TABLE -->
    <v-card class="ds-card mb-6" variant="flat" v-if="Schedules.length > 0">
      <v-toolbar color="transparent" density="compact" class="px-2">
        <v-icon class="mr-2" color="primary">mdi-table</v-icon>
        <span class="text-subtitle-1 font-weight-bold" style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))">
          Results
        </span>
        <v-chip class="ml-3" size="small" variant="tonal" color="primary">
          Showing {{ currentScheduleResultStart }}-{{ currentScheduleResultEnd }} of {{ scheduleSearchTotal }}
        </v-chip>
        <v-chip class="ml-2" size="small" variant="outlined" color="primary">
          Page {{ currentScheduleResultsPage }} / {{ totalScheduleResultPages }}
        </v-chip>
        <v-spacer></v-spacer>
        <v-btn icon="mdi-page-first" variant="text" density="comfortable" @click="previousScheduleResultsPage"
          :disabled="!hasPreviousScheduleResultsPage"></v-btn>
        <v-btn icon="mdi-page-next" variant="text" density="comfortable" @click="nextScheduleResultsPage"
          :disabled="!hasNextScheduleResultsPage"></v-btn>
      </v-toolbar>
      <div v-if="searchSummary.length" class="d-flex flex-wrap align-center px-4 pb-2" style="gap: 6px;">
        <span class="text-caption text-medium-emphasis">Showing results for</span>
        <v-chip v-for="label in searchSummary" :key="label" size="small" variant="outlined">{{ label }}</v-chip>
        <v-btn v-if="scheduleResultsMode === 'search'" size="small" variant="text" color="primary"
          prepend-icon="mdi-tune-variant" @click="advancedSearchOpen = true">Edit filters</v-btn>
      </div>
      <v-divider></v-divider>
      <v-alert v-if="showScheduleRefineHint" type="warning" variant="tonal" density="compact" border="start" class="ma-4 mb-0">
        This search returned {{ $countLabel(scheduleSearchTotal, 'appointment') }}. Refine the search filters if you need a narrower result set.
      </v-alert>
      <v-card-text class="pa-0">
        <ScheduleTable 
          ref="scheduleTable"
          @offer-closed="$refs.familyReplies?.reloadOffers()"
          :key="resultsKey"
          :follow-ups="scheduleResultsMode === 'followups'"
          :Schedules="Schedules" 
          @rowSelected="updateFamily" 
          nofItems="6"
          @updatedSchedule="updatedSchedule"
          @deferralSaved="deferralSaved"
          @showFamily="openFamilyDialog"
        ></ScheduleTable>
      </v-card-text>
    </v-card>

    <!-- Family Details Dialog -->
    <FamilyDetailsDialog v-model="familyDialogVisible" :family="familyDialogData" />

    <!-- Schedule Update Dialog (for upcoming cards) -->
    <scheduleDialog 
      ref="upcomingScheduleDialog" 
      :dialog="scheduleDialogVisible" 
      :currentSchedule="scheduleDialogData"
      :dialogType="'schedule'" 
      :currentFamily="scheduleDialogData.Family" 
      scheduleType="update"
      @close-dialog="scheduleDialogVisible = false"
      @newAppointment="onNewAppointment" 
      @deleteCurrentAppointment="onDeleteAppointment" 
      @newSchedule="updatedSchedule"
      @updatedSchedule="updatedSchedule" 
      @completedSchedule="updatedSchedule" 
    />
  </v-container>
</template>

<script>
import PracticeCalendar from "@/training/PracticeCalendar.vue";
import FamilyEmailReplies from "@/components/FamilyEmailReplies.vue";
import FamilyTexts from "@/components/FamilyTexts.vue";
import { countSavedReplies, startReplyChecks } from "@/utils/replyChecks";
import scheduleOffers from "@/services/scheduleOffers";
import { offerBadges, refreshOfferBadges } from "@/utils/offerBadges";
import ScheduleTable from "@/components/ScheduleTableNew.vue";
import UpcomingAppointments from "@/components/UpcomingAppointments.vue";
import AlertBanner from "@/components/AlertBanner.vue";
import FamilyDetailsDialog from "@/components/FamilyDetailsDialog.vue";
import scheduleDialog from "@/components/scheduleDialog.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import schedule from "@/services/schedule";
import moment from "moment-timezone";
import { useMainStore } from "@/stores/mainStore";

export default {
  name: "Appointment",
  components: {
    PracticeCalendar,
    ScheduleTable,
    UpcomingAppointments,
    AlertBanner,
    FamilyDetailsDialog,
    scheduleDialog,
    FamilyEmailReplies,
    FamilyTexts,
    ConfirmDlg,
  },
  setup() {
    const store = useMainStore();
    return { store, offerBadges };
  },
  props: {
    training: Boolean,
  },
  data() {
    return {
      replyCheckFailed: false,
      replyCheckUnsupported: false,
      savedReplyCount: 0,
      replyCheckVersion: 0,
      upcomingExpanded: true,
      advancedSearchOpen: false,
      familyDialogVisible: false,
      familyDialogData: {},
      scheduleDialogVisible: false,
      scheduleDialogData: {
        FK_Family: 1,
        Family: { NamePrimary: "" },
        Note: "",
        Appointments: [{
          FK_Family: 1,
          Study: { EmailTemplate: "", Lab: { PI: "" } },
          Family: { NamePrimary: "" },
          Child: { Name: "" },
        }],
      },

      queryString: {
        FamilyId: null,
        Email: null,
        Phone: null,
        NamePrimary: null,
        NameSecondary: null,
        Status: [],
        StudyName: [],
        AppointmentTimeBefore: null,
        AppointmentTimeAfter: null,
      },
      defaultQueryString: {
        FamilyId: null,
        Email: null,
        Phone: null,
        NamePrimary: null,
        NameSecondary: null,
        Status: [],
        StudyName: [],
        AppointmentTimeBefore: null,
        AppointmentTimeAfter: null,
      },
      dateMenuAfter: false,
      dateMenuBefore: false,
      datePickerAfter: null,
      datePickerBefore: null,
      Schedules: [],
      resultsKey: 0,
      scheduleSearchLimit: 100,
      scheduleSearchOffset: 0,
      scheduleSearchTotal: 0,
      scheduleSearchActive: false,
      scheduleResultsMode: null,
      lastScheduleQuery: null,
      // Ordered by how often staff look families up.
      searchingFields: [
        { label: "Primary caregiver", field: "NamePrimary", cols: 12 },
        { label: "Secondary caregiver", field: "NameSecondary", cols: 12 },
        { label: "Email", field: "Email", cols: 12, type: "email" },
        { label: "Phone", field: "Phone", cols: 7, type: "tel" },
        { label: "Family ID", field: "FamilyId", cols: 5 },
      ],
      Status: [
        "Confirmed",
        "TBD",
        "Rescheduling",
        "Rescheduled",
        "No Show",
        "Cancelled",
        "Rejected",
      ],
      index: -1,
    };
  },

  mounted() {
    this.startAppointmentChecks();
  },
  beforeUnmount() {
    this.replyCheckVersion++;
    this.replyChecks?.stop();
  },
  methods: {
    startAppointmentChecks() {
      this.replyChecks?.stop();
      const version = ++this.replyCheckVersion;
      const isCurrent = () => this.replyCheckVersion === version && Boolean(this.store.token);
      this.savedReplyCount = 0;
      this.replyChecks = startReplyChecks(async () => {
        try {
          const { data } = await scheduleOffers.checkReplies();
          return data.complete;
        } catch (error) {
          if (error.response?.status === 404) return "unsupported";
          throw error;
        }
      }, async (complete) => {
        const refreshed = await refreshOfferBadges();
        if (!isCurrent()) return;
        this.$refs.scheduleTable?.refreshOfferSummaries(false);
        this.$refs.familyReplies?.reloadOffers();
        this.replyCheckUnsupported = complete === "unsupported";
        this.replyCheckFailed = !complete || refreshed === false;
        if (refreshed?.followUps || (refreshed === false && this.offerBadges.followUps)) return;
        try {
          const count = await countSavedReplies(schedule, scheduleOffers, this.store.trainingMode, isCurrent);
          if (count != null && isCurrent()) this.savedReplyCount = count;
        } catch {
          if (isCurrent()) this.replyCheckFailed = true;
        }
      });
    },
    // Schedules with responses to offered times, from the alert or the
    // recruiter's notification email link (?offerSchedule=<id>).
    async showOfferResponses(ids, openId = null) {
      if (!ids?.length) return;
      this.store.setLoadingStatus(true);
      try {
        const { data } = await scheduleOffers.schedules(ids);
        this.Schedules = data;
        this.scheduleSearchOffset = 0;
        this.scheduleSearchTotal = data.length;
        this.scheduleSearchActive = true;
        this.scheduleResultsMode = null;
        const target = openId && data.find((row) => String(row.id) === String(openId));
        if (target) this.$nextTick(() => this.$refs.scheduleTable?.openOffer(target));
        else if (openId) {
          this.$refs.confirmD.open('Schedule not found', 'This schedule is not in your lab or no longer exists.', { color: 'warning', noconfirm: true });
        }
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      } finally {
        this.store.setLoadingStatus(false);
      }
    },

    openFamilyDialog(family) {
      if (family) {
        this.familyDialogData = family;
        this.familyDialogVisible = true;
      }
    },

    refreshUpcoming() {
      if (this.$refs.upcomingRef) {
        this.$refs.upcomingRef.fetchUpcoming();
      }
    },

    openScheduleDialog(scheduleItem) {
      this.scheduleDialogData = scheduleItem;
      this.scheduleDialogVisible = true;

      this.$nextTick(() => {
        if (this.$refs.upcomingScheduleDialog) {
          this.$refs.upcomingScheduleDialog.initiateVariables('schedule');
        }
      });
    },

    onNewAppointment(appointment) {
      if (this.scheduleDialogData.Appointments) {
        this.scheduleDialogData.Appointments.push(appointment);
      }
    },

    onDeleteAppointment(index) {
      if (this.scheduleDialogData.Appointments) {
        this.scheduleDialogData.Appointments.splice(index, 1);
      }
    },

    getSearchKeys(field, value) {
      if (value !== null && value !== undefined && field) {
        this.queryString[field] = value;
      }
    },

    onDatePickerAfter(date) {
      if (!date) return;
      const d = new Date(date);
      const formatted = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      this.queryString.AppointmentTimeAfter = formatted;
      this.getSearchKeys('AppointmentTimeAfter', formatted);
      this.dateMenuAfter = false;
    },

    onDatePickerBefore(date) {
      if (!date) return;
      const d = new Date(date);
      const formatted = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      this.queryString.AppointmentTimeBefore = formatted;
      this.getSearchKeys('AppointmentTimeBefore', formatted);
      this.dateMenuBefore = false;
    },

    resetScheduleSearchState() {
      this.scheduleSearchLimit = 100;
      this.scheduleSearchOffset = 0;
      this.scheduleSearchTotal = 0;
      this.scheduleSearchActive = false;
      this.scheduleResultsMode = null;
      this.lastScheduleQuery = null;
    },

    resetScheduleSearchForm() {
      this.queryString = Object.assign({}, this.defaultQueryString);
      this.queryString.Status = [];
      this.queryString.StudyName = [];
      this.index = -1;
    },

    async loadScheduleResults(mode, offset = 0, query = this.lastScheduleQuery) {
      const requestParams = {
        ...query,
        trainingMode: this.store.trainingMode,
        limit: this.scheduleSearchLimit,
        offset,
      };

      let result;
      switch (mode) {
        case "followups":
          result = await schedule.searchFollowUps(requestParams);
          break;
        case "today":
          result = await schedule.today(requestParams);
          break;
        case "tomorrow":
          result = await schedule.tomorrow(requestParams);
          break;
        case "thisWeek":
          result = await schedule.week(requestParams);
          break;
        default:
          result = await schedule.search(requestParams);
          break;
      }

      const payload = result.data || {};
      if (mode === "followups") this.resultsKey++;
      this.Schedules = payload.schedules || [];

      const pagination = payload.pagination || {};
      this.scheduleSearchLimit = pagination.limit || this.scheduleSearchLimit;
      this.scheduleSearchOffset = pagination.offset || 0;
      this.scheduleSearchTotal = pagination.total || 0;
      this.scheduleSearchActive = true;
      this.lastScheduleQuery = query;
      this.scheduleResultsMode = mode;

      if (!this.Schedules || this.Schedules.length === 0) {
        this.$refs.confirmD.open('No Results', 'No study appointment can be found. Sorry~', { color: 'warning', noconfirm: true });
      }
    },

    async searchSchedule() {
      this.store.setLoadingStatus(true);

      try {
        await this.loadScheduleResults("search", 0, {
          ...this.queryString,
          Status: [...(this.queryString.Status || [])],
          StudyName: [...(this.queryString.StudyName || [])],
        });
        // Keep the panel open on no results so the filters can be adjusted.
        if (this.Schedules.length) this.advancedSearchOpen = false;
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      }

      // Filters stay filled in, so a search can be refined from the panel.
      setTimeout(() => this.store.setLoadingStatus(false), 1000);
    },

    async followupSearch() {
      refreshOfferBadges();
      this.store.setLoadingStatus(true);

      try {
        await this.loadScheduleResults("followups", 0, {});
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      }

      setTimeout(() => this.store.setLoadingStatus(false), 1000);
    },

    async studiesInaPeriod(serchRange) {
      this.store.setLoadingStatus(true);
      
      try {
        await this.loadScheduleResults(serchRange, 0, {});
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      }

      setTimeout(() => this.store.setLoadingStatus(false), 1000);
    },

    async nextScheduleResultsPage() {
      if (!this.hasNextScheduleResultsPage || !this.scheduleResultsMode) return;
      this.store.setLoadingStatus(true);
      try {
        await this.loadScheduleResults(this.scheduleResultsMode, this.scheduleSearchOffset + this.scheduleSearchLimit);
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      }
      setTimeout(() => this.store.setLoadingStatus(false), 1000);
    },

    async previousScheduleResultsPage() {
      if (!this.hasPreviousScheduleResultsPage || !this.scheduleResultsMode) return;
      this.store.setLoadingStatus(true);
      try {
        await this.loadScheduleResults(this.scheduleResultsMode, Math.max(0, this.scheduleSearchOffset - this.scheduleSearchLimit));
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      }
      setTimeout(() => this.store.setLoadingStatus(false), 1000);
    },

    async deferralSaved(deferral) {
      refreshOfferBadges();
      const row = this.Schedules.find(({ id }) => id === deferral.id);
      if (row) Object.assign(row, deferral);
      if (this.scheduleResultsMode !== "followups") return;

      const today = moment.tz(this.store.timeZone || "America/Toronto").format("YYYY-MM-DD");
      if (!deferral.DeferredUntil || deferral.DeferredUntil <= today) return;
      this.Schedules = this.Schedules.filter(({ id }) => id !== deferral.id);
      this.scheduleSearchTotal = Math.max(0, this.scheduleSearchTotal - 1);
      const offset = this.Schedules.length
        ? this.scheduleSearchOffset
        : Math.max(0, this.scheduleSearchOffset - this.scheduleSearchLimit);
      try {
        await this.loadScheduleResults("followups", offset);
      } catch (error) {
        if (error.response?.status !== 401) console.error(error);
      }
    },

    updatedSchedule(schedule) {
      refreshOfferBadges();
      let index = this.Schedules.findIndex((item) => item.id === schedule.id);

      if (index >= 0) {
        if (schedule.Completed === 1) {
          this.Schedules[index].Completed = 1;
        } else {
          Object.assign(this.Schedules[index], schedule);
        }
      }

      // Refresh upcoming appointments if the component is available
      if (this.$refs.upcomingRef) {
        this.$refs.upcomingRef.fetchUpcoming();
      }
    },

    updateFamily(family, index) {
      this.index = index;
      this.openFamilyDialog(family);
    },

    onSelectUpcoming(schedule) {
      if (schedule && schedule.Family) {
        this.openFamilyDialog(schedule.Family);
      }
    },


  },

  computed: {
    followUpResponses() {
      // Older badge endpoints only return personal unread alerts.
      if (!this.offerBadges.followUps) {
        return this.savedReplyCount;
      }
      return this.offerBadges.followUps[this.store.trainingMode ? "training" : "working"]?.length || 0;
    },
    currentScheduleResultStart() {
      if (!this.scheduleSearchActive || this.Schedules.length === 0) return 0;
      return this.scheduleSearchOffset + 1;
    },
    currentScheduleResultEnd() {
      if (!this.scheduleSearchActive || this.Schedules.length === 0) return 0;
      return this.scheduleSearchOffset + this.Schedules.length;
    },
    currentScheduleResultsPage() {
      if (!this.scheduleSearchActive) return 0;
      return Math.floor(this.scheduleSearchOffset / this.scheduleSearchLimit) + 1;
    },
    totalScheduleResultPages() {
      if (!this.scheduleSearchActive) return 0;
      return Math.ceil(this.scheduleSearchTotal / this.scheduleSearchLimit);
    },
    hasPreviousScheduleResultsPage() {
      return this.scheduleSearchActive && this.scheduleSearchOffset > 0;
    },
    hasNextScheduleResultsPage() {
      return this.scheduleSearchActive && this.currentScheduleResultEnd < this.scheduleSearchTotal;
    },
    showScheduleRefineHint() {
      return this.scheduleSearchActive && this.scheduleSearchTotal > 300;
    },
    activeFilterCount() {
      const q = this.queryString;
      return ["Email", "Phone", "NamePrimary", "NameSecondary", "FamilyId", "AppointmentTimeAfter", "AppointmentTimeBefore"]
        .filter((field) => String(q[field] ?? "").trim()).length +
        (q.Status?.length ? 1 : 0) + (q.StudyName?.length ? 1 : 0);
    },
    isSearchDisabled() {
      return this.activeFilterCount === 0;
    },
    // What the current results are for, shown above the table.
    searchSummary() {
      const quick = { today: "Today", tomorrow: "Tomorrow", thisWeek: "This week", followups: "Follow-ups" };
      if (quick[this.scheduleResultsMode]) return [quick[this.scheduleResultsMode]];
      const q = this.lastScheduleQuery || {};
      const studyNames = (q.StudyName || []).map((id) => this.store.studies.find((study) => study.id === id)?.StudyName || id);
      return [
        q.NamePrimary && `Primary: ${q.NamePrimary}`,
        q.NameSecondary && `Secondary: ${q.NameSecondary}`,
        q.Email && `Email: ${q.Email}`,
        q.Phone && `Phone: ${q.Phone}`,
        q.FamilyId && `Family #${q.FamilyId}`,
        studyNames.length && `Study: ${studyNames.join(", ")}`,
        q.Status?.length && `Status: ${q.Status.join(", ")}`,
        (q.AppointmentTimeAfter || q.AppointmentTimeBefore) &&
          `Date: ${q.AppointmentTimeAfter || "…"} – ${q.AppointmentTimeBefore || "…"}`,
      ].filter(Boolean);
    },
  },

  watch: {
    "$route.query.offerSchedule": {
      immediate: true,
      handler(id) {
        if (id && /^\d+$/.test(String(id))) this.showOfferResponses([Number(id)], id);
      },
    },
    "store.trainingMode"() {
      this.startAppointmentChecks();
    },
    training() {
      this.Schedules = [];
      this.resetScheduleSearchState();
    },
  },
};
</script>

<style scoped>
.search-group-label {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: rgb(var(--v-theme-primary));
  margin-bottom: 8px;
}
.reply-count {
  min-width: 20px;
  padding: 0 5px;
  line-height: 20px;
  font-weight: 700;
}
</style>
