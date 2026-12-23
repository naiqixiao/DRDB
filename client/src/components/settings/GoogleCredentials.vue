<template>
  <SettingsCard title="Google credentials" icon="mdi-google">
    <p class="text-body-2 mb-3">
      DRDB uses one Google OAuth client for every lab, admin and training account.
      Download the client JSON file from Google Cloud Console (APIs &amp; Services,
      Credentials, OAuth 2.0 Client IDs) and install it here. Do not edit or share the file.
    </p>
    <v-alert v-if="statusError" type="warning" variant="tonal" density="compact" class="mb-3">{{ statusError }}</v-alert>
    <v-alert v-else-if="status.invalid" type="error" variant="tonal" density="compact" class="mb-3">
      A credentials file is installed, but DRDB cannot use it. Install a new one.
    </v-alert>
    <div v-else-if="status.installed" class="mb-3">
      <v-chip size="x-small" variant="tonal" color="success" class="mb-2">
        <v-icon start size="12">mdi-check-circle</v-icon>File installed
      </v-chip>
      <p class="text-caption text-medium-emphasis mb-1">Type: {{ status.type }}</p>
      <p v-if="status.projectId" class="text-caption text-medium-emphasis mb-1">Project: {{ status.projectId }}</p>
      <p class="text-caption text-medium-emphasis mb-1">Client ID: {{ status.clientId }}</p>
      <p class="text-caption text-medium-emphasis mb-1">Redirect URIs: {{ (status.redirectUris || []).join(", ") }}</p>
      <p v-if="status.installedAt" class="text-caption text-medium-emphasis">Installed: {{ new Date(status.installedAt).toLocaleString() }}</p>
    </div>
    <p v-else class="text-body-2 mb-3">No Google credentials file is installed yet.</p>
    <p class="text-body-2 mb-3">The file check does not verify sign-in, account permissions or enabled APIs.
      After changing clients, reconnect the admin, each lab and any training accounts.
      Verify Gmail and Calendar with a test account, and Forms and Drive if using time offers.</p>

    <v-file-input :model-value="file" :disabled="busy" accept=".json,application/json" label="OAuth client JSON file"
      variant="outlined" density="compact" prepend-icon="" hide-details class="mb-3"
      @update:model-value="onFileSelected" />
    <div class="d-flex flex-wrap ga-2 mb-3">
      <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-magnify"
        :disabled="!pendingText || busy" :loading="busy" @click="checkFile">Check file</v-btn>
      <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-content-save"
        :disabled="!checked || !pendingText || busy" :loading="busy" @click="installFile()">Install</v-btn>
      <v-btn variant="text" size="small" :disabled="!pendingText || busy" @click="cancelPending">Cancel</v-btn>
    </div>

    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
    <v-alert v-if="success" type="success" variant="tonal" density="compact" class="mb-3">{{ success }}</v-alert>
    <template v-if="checked">
      <p class="text-body-2 mb-2">Checked: {{ checked.type }} client, {{ checked.clientId }}.</p>
      <v-alert v-for="warning in checked.warnings" :key="warning" type="warning" variant="tonal"
        density="compact" class="mb-2">{{ warning }}</v-alert>
    </template>

    <v-dialog v-model="showReplace" max-width="520px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title class="ds-header-gradient">Replace Google credentials?</v-card-title>
        <v-card-text class="pt-5">
          <p class="text-body-2">{{ replaceMessage }}</p>
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-spacer />
          <v-btn variant="text" @click="showReplace = false">Cancel</v-btn>
          <v-btn color="error" variant="flat" :loading="busy" @click="confirmReplace">Replace and reconnect later</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </SettingsCard>
</template>

<script>
import SettingsCard from "@/components/settings/SettingsCard.vue";
import systemSetting from "@/services/systemSetting";

export function nextStepMessage(installation) {
  if (installation === "replaced") return "Google client replaced. Use Setup Admin again, then reconnect every lab and any training accounts before resuming Google tasks.";
  if (installation === "same") return "Credentials updated for the same Google client. Verify existing connections and reconnect any that fail.";
  return "Google credentials installed. Next step: click Setup Admin to connect the admin Google account.";
}

export default {
  name: "GoogleCredentials",
  components: { SettingsCard },
  data() {
    return {
      status: { installed: false },
      statusError: "",
      file: null,
      pendingText: "",
      checked: null,
      error: "",
      success: "",
      busy: false,
      showReplace: false,
      replaceMessage: "",
    };
  },
  created() {
    this.loadStatus();
  },
  methods: {
    async loadStatus() {
      try {
        const { data } = await systemSetting.getGoogleCredentialsStatus();
        this.status = data;
        this.statusError = "";
      } catch {
        this.statusError = "Could not check whether a credentials file is installed.";
      }
    },
    onFileSelected(value) {
      const file = Array.isArray(value) ? value[0] : value;
      this.clearPending();
      if (!file) return;
      this.file = file;
      const reader = new FileReader();
      reader.onload = () => {
        if (this.file !== file) return;
        this.pendingText = String(reader.result || "");
      };
      reader.readAsText(file);
    },
    clearPending() {
      this.file = null;
      this.pendingText = "";
      this.checked = null;
      this.error = "";
      this.success = "";
      this.showReplace = false;
    },
    cancelPending() {
      this.clearPending();
    },
    async checkFile() {
      this.busy = true;
      this.error = "";
      this.success = "";
      this.checked = null;
      try {
        const { data } = await systemSetting.checkGoogleCredentials({
          file: this.pendingText,
          origin: window.location.origin,
        });
        this.checked = data;
      } catch (e) {
        this.error = e?.response?.data?.message || "Could not check this file. Try again.";
      } finally {
        this.busy = false;
      }
    },
    async installFile(confirm = false) {
      this.busy = true;
      this.error = "";
      this.success = "";
      try {
        const { data } = await systemSetting.installGoogleCredentials({
          file: this.pendingText,
          origin: window.location.origin,
          confirm,
        });
        this.checked = data;
        this.status = data;
        this.pendingText = "";
        this.file = null;
        this.success = nextStepMessage(data.installation);
        this.showReplace = false;
      } catch (e) {
        const response = e?.response;
        // The server decides: another Admin may have changed the file meanwhile.
        if (response?.status === 409) {
          this.replaceMessage = response.data?.message || "This file uses a different Google client. All Google accounts will have to be connected again.";
          this.showReplace = true;
        } else {
          this.showReplace = false;
          this.error = response?.data?.message || "Could not install this file. Nothing was saved.";
        }
      } finally {
        this.busy = false;
      }
    },
    confirmReplace() {
      this.installFile(true);
    },
  },
};
</script>
