<template>
  <v-alert
    v-if="shouldShow"
    type="info"
    variant="tonal"
    density="compact"
    :closable="true"
    class="update-notice mx-4 mt-3"
    icon="mdi-information-outline"
    @click:close="dismiss"
  >
    <div class="d-flex align-center flex-wrap ga-2">
      <span>DRDB {{ status.latest.version }} is available. You have {{ status.currentVersion }}.</span>
      <v-spacer />
      <v-btn size="small" variant="tonal" color="primary" @click="viewUpdate">View update</v-btn>
    </div>
  </v-alert>
</template>

<script>
import systemUpdate from "@/services/systemUpdate";
import { useMainStore } from "@/stores/mainStore";

const DISMISSED_KEY = "drdbUpdateNoticeDismissed";
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

export default {
  name: "UpdateNotice",
  setup() {
    return { store: useMainStore() };
  },
  data() {
    return {
      status: null,
      dismissedVersion: null,
      fetchedForToken: null,
      refreshTimer: null,
    };
  },
  computed: {
    isLoginRoute() {
      return this.$route?.name === "Login" || this.$route?.path === "/";
    },
    isSetupRoute() {
      return this.$route?.name === "Setup Wizard" || this.$route?.path === "/setup";
    },
    isEligible() {
      return Boolean(
        this.store.token &&
        this.store.role === "Admin" &&
        !this.store.trainingMode &&
        !this.isLoginRoute &&
        !this.isSetupRoute
      );
    },
    shouldShow() {
      return Boolean(
        this.isEligible &&
        this.status?.updateAvailable &&
        this.status?.latest &&
        this.dismissedVersion !== this.status.latest.version
      );
    },
  },
  watch: {
    isEligible(eligible) {
      if (eligible && this.fetchedForToken !== this.store.token) this.fetchStatus();
    },
  },
  mounted() {
    try {
      this.dismissedVersion = window.localStorage.getItem(DISMISSED_KEY);
    } catch {
      this.dismissedVersion = null;
    }
    if (this.isEligible) this.fetchStatus();
    this.refreshTimer = setInterval(() => this.fetchStatus(), REFRESH_INTERVAL_MS);
  },
  beforeUnmount() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  },
  methods: {
    async fetchStatus() {
      if (!this.isEligible) return;
      const token = this.store.token;
      try {
        const response = await systemUpdate.getStatus();
        this.status = response.data;
        this.fetchedForToken = token;
      } catch {
        // Failures are silent: the notice simply stays hidden. The token is
        // not marked as fetched, so the next scheduled check can retry.
      }
    },
    dismiss() {
      this.dismissedVersion = this.status?.latest?.version || null;
      try {
        if (this.dismissedVersion) window.localStorage.setItem(DISMISSED_KEY, this.dismissedVersion);
      } catch {
        // localStorage may be unavailable; dismissal still applies this visit.
      }
    },
    viewUpdate() {
      this.$router.push({ name: "Settings", query: { tab: "system", section: "updates" } });
    },
  },
};
</script>
