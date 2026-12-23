<template>
  <SettingsCard title="Updates" icon="mdi-update">
    <v-progress-linear v-if="loading && !status" indeterminate class="mb-3" aria-label="Loading update status" />

    <div v-if="status" class="mb-3">
      <div class="d-flex flex-wrap align-center ga-2">
        <span class="text-body-1"><strong>Installed version:</strong> {{ status.currentVersion }}</span>
        <v-spacer />
        <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-refresh" :loading="checking" :disabled="checking || !status.checkEnabled || jobRunning" @click="checkNow">Check now</v-btn>
      </div>
      <p class="text-caption text-medium-emphasis mt-2 mb-0">
        {{ status.checkedAt ? `Last checked: ${formatDateTime(status.checkedAt)}` : "Not checked yet." }}
      </p>
    </div>

    <v-alert v-if="loadError && !status" type="error" variant="tonal" density="compact" class="mb-3" icon="mdi-alert-outline">
      Could not check for updates. Please try again in a moment.
    </v-alert>

    <v-alert v-if="status && !status.checkEnabled" type="info" variant="tonal" density="compact" class="mb-3" icon="mdi-information-outline">
      Update checks are turned off on this server, so DRDB cannot check for new versions.
    </v-alert>

    <v-alert v-else-if="status && status.checkError" type="warning" variant="tonal" density="compact" class="mb-3" icon="mdi-alert-outline">
      The last check did not work: {{ status.checkError }} You can try checking again.
    </v-alert>

    <v-alert v-else-if="status && !status.updateAvailable" type="success" variant="tonal" density="compact" class="mb-3" icon="mdi-check-circle">
      You are using the latest version of DRDB.
    </v-alert>

    <template v-if="status && status.updateAvailable && status.latest">
      <v-divider class="my-4" />
      <div class="d-flex flex-wrap align-baseline ga-2 mb-1">
        <span class="text-subtitle-1 font-weight-bold">DRDB {{ status.latest.version }} is available</span>
        <v-spacer />
        <span v-if="status.latest.publishedAt" class="text-caption text-medium-emphasis">
          Published {{ formatDateTime(status.latest.publishedAt) }}
        </span>
      </div>
      <a
        v-if="safeReleaseUrl"
        :href="safeReleaseUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="text-primary text-body-2 d-inline-block mb-3"
      >View this release on GitHub</a>

      <p class="text-caption font-weight-bold text-uppercase text-medium-emphasis mb-1">Release notes</p>
      <div v-if="noteBlocks.length" class="release-notes mb-3">
        <template v-for="(block, index) in noteBlocks" :key="index">
          <component
            :is="`h${Math.min(block.level, 6)}`"
            v-if="block.type === 'heading'"
            class="release-heading"
          >{{ block.text }}</component>
          <ul v-else-if="block.type === 'list' && !block.ordered" class="release-list">
            <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ item }}</li>
          </ul>
          <ol v-else-if="block.type === 'list' && block.ordered" class="release-list">
            <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ item }}</li>
          </ol>
          <p v-else class="release-paragraph">{{ block.text }}</p>
        </template>
      </div>
      <p v-else class="text-body-2 text-medium-emphasis mb-3">No release notes were provided for this release.</p>

      <v-alert v-if="status.automatic && !status.updater?.online" type="warning" variant="tonal" density="compact" class="mb-3" icon="mdi-alert-outline">
        One-click updates are not set up on this server, so the update cannot be started from here.
        <a href="https://github.com/naiqixiao/DRDB#one-click-updates" target="_blank" rel="noopener noreferrer" class="text-primary">Learn how to set up one-click updates</a>
      </v-alert>
      <v-alert v-else-if="!status.automatic" type="warning" variant="tonal" density="compact" class="mb-3" icon="mdi-alert-outline">
        {{ status.automaticReason || "This release needs manual steps, so it cannot be installed automatically." }}
      </v-alert>

      <div class="d-flex flex-wrap align-center ga-2">
        <v-btn
          color="primary"
          variant="flat"
          prepend-icon="mdi-update"
          :loading="starting"
          :disabled="!canUpdate"
          @click="confirmDialog = true"
        >Update now</v-btn>
        <span v-if="startError" class="text-error text-body-2">{{ startError }}</span>
      </div>
    </template>

    <v-divider v-if="job" class="my-4" />
    <div v-if="jobRunning && !stalled">
      <p class="text-subtitle-1 font-weight-bold mb-1">Updating DRDB…</p>
      <p v-if="pollError" class="text-body-2 mb-3">DRDB is restarting. Keep this page open.</p>
      <p v-else-if="job.message" class="text-body-2 text-medium-emphasis mb-3">{{ job.message }}</p>
      <ul class="update-steps">
        <li v-for="(step, index) in steps" :key="step.key" class="update-step">
          <v-icon v-if="index < currentStep" size="20" color="success">mdi-check-circle</v-icon>
          <v-progress-circular v-else-if="index === currentStep" size="20" width="2" indeterminate color="primary" />
          <v-icon v-else size="20" color="medium-emphasis">mdi-clock-outline</v-icon>
          <span :class="{ 'font-weight-bold': index === currentStep }">{{ step.label }}</span>
        </li>
      </ul>
    </div>

    <v-alert v-if="stalled" type="error" variant="tonal" density="compact" class="mb-3" icon="mdi-alert-outline">
      This update has taken longer than expected. Please contact whoever manages the server.
    </v-alert>

    <template v-if="job && !jobRunning && !stalled">
      <v-alert v-if="job.phase === 'succeeded' && justFinished" type="success" variant="tonal" class="mb-3" icon="mdi-check-circle">
        DRDB {{ job.toVersion }} is installed.
        <div class="mt-3">
          <v-btn color="primary" variant="flat" prepend-icon="mdi-refresh" @click="reloadPage">Reload DRDB</v-btn>
        </div>
      </v-alert>
      <v-alert v-else-if="job.phase === 'rolled_back' && justFinished" type="warning" variant="tonal" class="mb-3" icon="mdi-alert-outline">
        {{ job.message }}
      </v-alert>
      <v-alert v-else-if="job.phase === 'failed'" type="error" variant="tonal" class="mb-3" icon="mdi-alert-outline">
        {{ job.message }}
      </v-alert>
      <p v-else class="text-caption text-medium-emphasis mb-0">
        Last update: {{ lastUpdateSummary }}
      </p>
    </template>

    <v-dialog v-model="confirmDialog" max-width="560px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title class="ds-header-gradient">Update DRDB to {{ status?.latest?.version }}?</v-card-title>
        <v-card-text class="pt-5">
          <p class="text-body-1 mb-3">DRDB will be backed up first.</p>
          <p class="text-body-1 mb-3">DRDB will be unavailable for a few minutes, so colleagues should save their work.</p>
          <p class="text-body-1 mb-0">If the new version does not start, the previous one is restored.</p>
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-spacer />
          <v-btn variant="text" @click="confirmDialog = false">Cancel</v-btn>
          <v-btn color="primary" variant="flat" @click="confirmUpdate">Back up and update</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </SettingsCard>
</template>

<script>
import SettingsCard from "@/components/settings/SettingsCard.vue";
import systemUpdate from "@/services/systemUpdate";

const FINAL_PHASES = ["succeeded", "rolled_back", "failed"];
const POLL_INTERVAL_MS = 3000;
const STALLED_AFTER_MS = 20 * 60 * 1000;
const STEPS = [
  { key: "backup", label: "Back up", phases: ["backing_up"] },
  { key: "install", label: "Download and install", phases: ["queued", "preparing", "installing"] },
  { key: "restart", label: "Restart", phases: ["restarting"] },
  { key: "check", label: "Check", phases: ["checking"] },
];

export default {
  name: "SystemUpdate",
  components: { SettingsCard },
  data() {
    return {
      status: null,
      loading: false,
      checking: false,
      starting: false,
      confirmDialog: false,
      loadError: false,
      startError: null,
      pollTimer: null,
      pollError: false,
      stalled: false,
      justFinished: false,
      seenRunning: false,
      pollBase: null,
      steps: STEPS,
    };
  },
  computed: {
    job() {
      return this.status?.job || null;
    },
    jobRunning() {
      return Boolean(this.job && !FINAL_PHASES.includes(this.job.phase));
    },
    canUpdate() {
      return Boolean(
        this.status?.updateAvailable &&
        this.status?.automatic &&
        this.status?.updater?.online &&
        !this.jobRunning &&
        !this.starting
      );
    },
    safeReleaseUrl() {
      const url = this.status?.latest?.url;
      return typeof url === "string" && url.startsWith("https://github.com/") ? url : null;
    },
    currentStep() {
      if (!this.job) return 0;
      const index = STEPS.findIndex((step) => step.phases.includes(this.job.phase));
      return index === -1 ? STEPS.length - 1 : index;
    },
    noteBlocks() {
      return parseReleaseNotes(this.status?.latest?.notes || "");
    },
    lastUpdateSummary() {
      if (!this.job) return "";
      const when = this.job.updatedAt ? ` on ${this.formatDateTime(this.job.updatedAt)}` : "";
      if (this.job.phase === "succeeded") return `DRDB ${this.job.toVersion} was updated successfully${when}.`;
      if (this.job.phase === "rolled_back") return `${this.job.message || "The previous version was restored."}${when}`;
      return this.job.message || "An update finished.";
    },
  },
  mounted() {
    this.loadStatus();
  },
  beforeUnmount() {
    this.stopPolling();
  },
  methods: {
    formatDateTime(value) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
    },
    async loadStatus() {
      this.loading = true;
      this.loadError = false;
      try {
        const response = await systemUpdate.getStatus();
        this.status = response.data;
        if (this.jobRunning) this.startPolling();
        else this.stopPolling();
      } catch {
        this.loadError = true;
      } finally {
        this.loading = false;
      }
    },
    async checkNow() {
      if (this.jobRunning) return;
      this.checking = true;
      this.loadError = false;
      try {
        const response = await systemUpdate.check();
        this.status = response.data;
      } catch {
        this.loadError = true;
      } finally {
        this.checking = false;
      }
    },
    async confirmUpdate() {
      const version = this.status?.latest?.version;
      if (!version) return;
      this.confirmDialog = false;
      this.starting = true;
      this.startError = null;
      try {
        const response = await systemUpdate.start(version);
        this.status = response.data;
        this.justFinished = false;
        if (this.jobRunning) this.startPolling();
      } catch (error) {
        this.startError = error?.response?.data?.message || "The update could not be started. Please try again.";
      } finally {
        this.starting = false;
      }
    },
    reloadPage() {
      window.location.reload();
    },
    startPolling() {
      this.seenRunning = true;
      this.stalled = false;
      this.pollError = false;
      if (this.pollTimer) return;
      const updated = this.job?.updatedAt ? Date.parse(this.job.updatedAt) : NaN;
      this.pollBase = Number.isNaN(updated) ? Date.now() : updated;
      this.pollTimer = setInterval(() => this.pollStatus(), POLL_INTERVAL_MS);
    },
    stopPolling() {
      if (this.pollTimer) clearInterval(this.pollTimer);
      this.pollTimer = null;
    },
    async pollStatus() {
      if (Date.now() - (this.pollBase || Date.now()) > STALLED_AFTER_MS) {
        this.stopPolling();
        this.stalled = true;
        return;
      }
      try {
        const response = await systemUpdate.getStatus();
        this.status = response.data;
        this.pollError = false;
        if (!this.jobRunning) {
          this.stopPolling();
          if (this.seenRunning) this.justFinished = true;
        }
      } catch {
        // DRDB may be restarting (network error, 502, 503 or 504): keep
        // showing progress and keep polling.
        this.pollError = true;
      }
    },
  },
};

// Keep the words, drop the Markdown marks around them.
function plainText(text) {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

function parseReleaseNotes(notes) {
  const blocks = [];
  let list = null;
  let paragraph = [];
  const flushList = () => {
    if (list) {
      blocks.push(list);
      list = null;
    }
  };
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join("\n") });
      paragraph = [];
    }
  };
  for (const line of plainText(String(notes || "")).split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const unordered = /^[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      flushParagraph();
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
    } else if (unordered || ordered) {
      flushParagraph();
      const orderedList = Boolean(ordered);
      const item = (unordered || ordered)[1].trim();
      if (list && list.ordered === orderedList) {
        list.items.push(item);
      } else {
        flushList();
        list = { type: "list", ordered: orderedList, items: [item] };
      }
    } else if (line.trim() === "") {
      flushList();
      flushParagraph();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushList();
  flushParagraph();
  return blocks;
}
</script>

<style scoped>
.release-notes {
  max-height: 320px;
  overflow-y: auto;
  padding: 4px 2px;
}

.release-heading {
  margin: 10px 0 4px;
  font-weight: 700;
}

.release-paragraph {
  white-space: pre-line;
  margin: 0 0 8px;
}

.release-list {
  margin: 0 0 8px 20px;
}

.update-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.update-step {
  display: flex;
  align-items: center;
  gap: 10px;
}
</style>
