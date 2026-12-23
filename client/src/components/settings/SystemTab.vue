<template>
  <ConfirmDlg ref="confirmD" />

  <v-chip-group v-model="section" mandatory color="primary" class="mb-3">
    <v-chip value="general" filter>General</v-chip>
    <v-chip value="branding" filter>Branding</v-chip>
    <v-chip value="ai" filter>AI</v-chip>
    <v-chip value="database" filter>Database</v-chip>
    <v-chip value="migration" filter>Migration</v-chip>
    <v-chip value="updates" filter>Updates</v-chip>
  </v-chip-group>

  <v-window v-model="section">
    <v-window-item value="general">
      <v-row>
        <v-col cols="12" md="6">
          <SettingsCard title="Timezone and labs" icon="mdi-earth">
            <v-select v-model="generalTimezone" :items="timezoneOptions" label="Select General Timezone" variant="outlined"
              density="compact" hide-details prepend-inner-icon="mdi-clock-outline" class="mb-3" />
            <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-content-save" :loading="generalSettingLoading" @click="saveGeneralTimezone">Save General TZ</v-btn>
            <v-divider class="my-4" />
            <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-plus-circle-outline" :disabled="!store.adminEmailStatus" @click="dialogNewLab = true">Create Lab</v-btn>
            <p v-if="!store.adminEmailStatus" class="text-caption text-medium-emphasis mt-2">Set up the admin email before creating a lab.</p>
          </SettingsCard>
        </v-col>
        <v-col cols="12" md="6">
          <SettingsCard title="Admin Email" icon="mdi-shield-account-outline">
            <template #actions>
              <v-chip v-if="store.adminEmailStatus" size="x-small" variant="tonal" color="success">
                <v-icon start size="12">mdi-check-circle</v-icon>Connected
              </v-chip>
              <v-chip v-else size="x-small" variant="tonal" color="error">Not set up</v-chip>
            </template>
            <v-text-field hide-details label="Administration email" :model-value="adminEmail" readonly placeholder="No email is set up"
              variant="outlined" density="compact" prepend-inner-icon="mdi-email-outline" class="mb-3" bg-color="textbackground" />
            <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-google" @click="$emit('connect-google')">Setup Admin</v-btn>
          </SettingsCard>
        </v-col>
      </v-row>
      <OperationsSettings ref="operations" />
    </v-window-item>

    <v-window-item value="branding">
      <SettingsCard title="Global Branding" icon="mdi-palette-outline">
        <v-row>
          <v-col cols="12" md="6">
            <v-text-field v-model="brandingConfig.appTitle" label="Website Title (Tab Text)" variant="outlined" density="compact"
              prepend-inner-icon="mdi-format-title" hint="Shown on the browser tab." persistent-hint class="mb-3" @update:model-value="previewBrandingTitle" />
            <v-text-field v-model="brandingConfig.loginHeading" label="Login Heading" variant="outlined" density="compact" prepend-inner-icon="mdi-format-header-1" />
            <v-text-field v-model="brandingConfig.loginSubheading" label="Login Subheading" variant="outlined" density="compact" prepend-inner-icon="mdi-format-text" />
          </v-col>
          <v-col cols="12" md="6">
            <v-file-input accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/x-icon" label="Upload Global Logo"
              variant="outlined" density="compact" prepend-inner-icon="mdi-upload" prepend-icon="" :loading="brandingUploadLoading.globalLogo"
              @update:model-value="uploadGlobalBrandingAsset('logo', $event)" />
            <v-file-input accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon" label="Upload Global Favicon"
              variant="outlined" density="compact" prepend-inner-icon="mdi-upload" prepend-icon="" :loading="brandingUploadLoading.globalFavicon"
              @update:model-value="uploadGlobalBrandingAsset('favicon', $event)" />
            <v-switch v-model="showAdvancedBrandingUrls" label="Show advanced image URL fields" color="primary" hide-details density="compact" class="mb-2" />
            <v-expand-transition>
              <div v-if="showAdvancedBrandingUrls">
                <v-text-field v-model="brandingConfig.logoUrl" label="Global Logo URL" variant="outlined" density="compact" prepend-inner-icon="mdi-image-outline" />
                <v-text-field v-model="brandingConfig.faviconUrl" label="Global Favicon URL" variant="outlined" density="compact" prepend-inner-icon="mdi-tab" />
              </div>
            </v-expand-transition>
          </v-col>
        </v-row>
        <div class="d-flex justify-end">
          <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-content-save" :loading="brandingSettingLoading" @click="saveBrandingSettings">Save Global Branding</v-btn>
        </div>
      </SettingsCard>
    </v-window-item>

    <v-window-item value="ai">
      <AiSettings />
    </v-window-item>

    <v-window-item value="database">
      <DatabaseSettings />
    </v-window-item>

    <v-window-item value="updates">
      <SystemUpdate />
    </v-window-item>

    <v-window-item value="migration">
      <SettingsCard title="System Migration" icon="mdi-database-sync-outline" color="error">
        <p class="text-body-2 text-muted mb-4">Create an encrypted full-system archive for a new DRDB deployment, or replace this deployment from a prior archive. Archives include participant data and Google credentials.</p>
        <v-text-field v-model="migrationExportPassphrase" type="password" label="New archive passphrase" hint="At least 12 characters. It is not stored by DRDB." persistent-hint variant="outlined" density="compact" class="mb-3" style="max-width: 420px" />
        <div class="d-flex flex-wrap ga-2">
          <v-btn color="primary" variant="tonal" prepend-icon="mdi-download" :loading="migrationExportLoading" :disabled="migrationExportPassphrase.length < 12" @click="exportSystemMigration">Export migration</v-btn>
          <v-btn color="error" variant="tonal" prepend-icon="mdi-upload" :disabled="migrationExportLoading" @click="migrationImportDialog = true">Import migration</v-btn>
        </div>
      </SettingsCard>
    </v-window-item>
  </v-window>

  <v-dialog v-model="migrationImportDialog" max-width="560px" persistent>
    <v-card class="ds-card" variant="flat">
      <v-card-title class="ds-header-gradient">Import complete system migration</v-card-title>
      <v-card-text class="pt-5">
        <v-alert type="warning" variant="tonal" density="compact" class="mb-4">
          This permanently replaces this system's database, uploaded files, and Google tokens. A local pre-import backup is created first.
        </v-alert>
        <v-file-input accept=".drdb-migration,application/octet-stream" label="Migration archive" variant="outlined" density="compact" prepend-icon="" @update:model-value="selectMigrationFile" />
        <v-text-field v-model="migrationImportPassphrase" type="password" label="Archive passphrase" variant="outlined" density="compact" />
        <v-text-field v-model="migrationConfirmation" label="Type REPLACE THIS SYSTEM to continue" variant="outlined" density="compact" />
      </v-card-text>
      <v-card-actions class="px-6 pb-5">
        <v-spacer />
        <v-btn variant="text" :disabled="migrationLoading" @click="closeMigrationImport">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="migrationLoading" :disabled="!canImportMigration" @click="importSystemMigration">Replace system</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="dialogNewLab" max-width="800px" persistent scrollable>
    <v-card class="ds-card" variant="flat">
      <v-card-title class="d-flex justify-space-between align-center py-4 ds-header-gradient">
        <span class="text-h6 font-weight-bold" style="font-family: var(--ds-font-family-heading)">Create New Lab</span>
        <v-btn icon="mdi-close" variant="text" density="comfortable" @click="closeNewLab" />
      </v-card-title>
      <v-divider />
      <v-card-text class="pt-6 pb-2" style="max-height: 70vh">
        <v-form ref="formNewLab">
          <div class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1">Lab Identity</div>
          <v-row dense class="mb-4">
            <v-col cols="12" md="6">
              <v-text-field v-model="currentLab.LabName" label="Lab Name *" variant="outlined" density="compact" :rules="[(v) => !!v || 'Lab Name is required']" />
            </v-col>
            <v-col cols="12" md="6">
              <v-text-field v-model="currentLab.ZoomLink" label="Default Zoom Link" variant="outlined" density="compact" />
            </v-col>
          </v-row>
          <v-divider class="mb-4" />
          <div class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1">PI / Lab Manager Profile</div>
          <v-row dense>
            <v-col v-for="item in labPI" :key="item.label" cols="12" md="6">
              <v-select v-if="item.options" v-model="currentLab.Personnels[0][item.field]" :items="roleOptions" :label="item.label" :rules="rulesFor(item)" variant="outlined" density="compact" />
              <v-text-field v-else v-model="currentLab.Personnels[0][item.field]" :label="item.label" :rules="rulesFor(item)" variant="outlined" density="compact" />
            </v-col>
          </v-row>
        </v-form>
      </v-card-text>
      <v-card-actions class="px-6 pb-6 pt-0">
        <v-spacer />
        <v-btn color="grey-darken-1" variant="text" @click="closeNewLab">Cancel</v-btn>
        <v-btn color="primary" variant="flat" prepend-icon="mdi-content-save" @click="saveNewLab">Create Lab</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import lab from "@/services/lab";
import systemSetting from "@/services/systemSetting";
import systemMigration from "@/services/systemMigration";
import brandingService, { DEFAULT_BRANDING } from "@/services/branding";
import timezones from "@/constants/timezones";
import SettingsCard from "@/components/settings/SettingsCard.vue";
import AiSettings from "@/components/AiSettings.vue";
import OperationsSettings from "./OperationsSettings.vue";
import DatabaseSettings from "@/components/DatabaseSettings.vue";
import SystemUpdate from "@/components/settings/SystemUpdate.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import { useMainStore } from "@/stores/mainStore";

const emptyLab = () => ({
  LabName: "",
  PI: "",
  ZoomLink: "",
  Personnels: [{ Name: "", Initial: "", Role: "", Email: "", Calendar: "" }],
});

export default {
  name: "SettingsSystemTab",
  components: { SettingsCard, AiSettings, OperationsSettings, DatabaseSettings, SystemUpdate, ConfirmDlg },
  props: {
    adminEmail: { type: String, default: "" },
  },
  emits: ["connect-google"],
  setup() {
    return { store: useMainStore() };
  },
  data() {
    return {
      section: "general",
      timezoneOptions: timezones,
      generalTimezone: null,
      generalSettingLoading: false,
      brandingConfig: { ...DEFAULT_BRANDING },
      brandingSettingLoading: false,
      brandingUploadLoading: { globalLogo: false, globalFavicon: false },
      showAdvancedBrandingUrls: false,
      migrationExportPassphrase: "",
      migrationExportLoading: false,
      migrationImportDialog: false,
      migrationFile: null,
      migrationImportPassphrase: "",
      migrationConfirmation: "",
      migrationLoading: false,
      dialogNewLab: false,
      currentLab: emptyLab(),
      roleOptions: ["PI", "Lab manager"],
      labPI: [
        { label: "Name of PI/Manager *", field: "Name", required: true },
        { label: "Initials *", field: "Initial", required: true },
        { label: "Email of PI/Manager *", field: "Email", required: true },
        { label: "Phone", field: "Phone" },
        { label: "Role *", field: "Role", options: "role", required: true },
        { label: "Calendar of PI/Manager", field: "Calendar" },
      ],
    };
  },
  computed: {
    canImportMigration() {
      return this.migrationFile && this.migrationImportPassphrase.length >= 12 && this.migrationConfirmation === "REPLACE THIS SYSTEM";
    },
  },
  mounted() {
    this.applySectionFromQuery();
    this.loadBrandingSettings();
    this.loadGeneralTimezone();
  },
  watch: {
    "$route.query.section"() {
      this.applySectionFromQuery();
    },
    // Drop the link's section once the Admin moves on, so the same link works again.
    section(section) {
      const query = { ...this.$route.query };
      if (section === "updates" || !query.section) return;
      delete query.section;
      this.$router.replace({ query });
    },
  },
  methods: {
    applySectionFromQuery() {
      if (this.$route.query.section === "updates") this.section = "updates";
    },
    async exportSystemMigration() {
      if (this.store.role !== "Admin" || this.migrationExportPassphrase.length < 12) return;
      this.migrationExportLoading = true;
      try {
        const response = await systemMigration.exportMigration(this.migrationExportPassphrase);
        const url = URL.createObjectURL(new Blob([response.data]));
        const link = document.createElement("a");
        link.href = url;
        link.download = `drdb-migration-${new Date().toISOString().slice(0, 10)}.drdb-migration`;
        link.click();
        URL.revokeObjectURL(url);
        this.migrationExportPassphrase = "";
      } catch (error) {
        this.$refs.confirmD.open("Export failed", error?.response?.data?.message || "Could not create the migration archive.", { color: "error", noconfirm: true });
      }
      this.migrationExportLoading = false;
    },
    selectMigrationFile(value) {
      this.migrationFile = Array.isArray(value) ? value[0] : value;
    },
    closeMigrationImport() {
      this.migrationImportDialog = false;
      this.migrationFile = null;
      this.migrationImportPassphrase = "";
      this.migrationConfirmation = "";
    },
    async importSystemMigration() {
      if (this.store.role !== "Admin" || !this.canImportMigration) return;
      this.migrationLoading = true;
      try {
        await systemMigration.importMigration(this.migrationFile, this.migrationImportPassphrase);
        this.closeMigrationImport();
        this.$refs.confirmD.open("Migration complete", "The system was replaced successfully. Please sign in again using an account from the imported system.", { color: "success", noconfirm: true });
      } catch (error) {
        this.$refs.confirmD.open("Import failed", error?.response?.data?.message || "The archive could not be imported. This system was not changed unless the restore had already begun.", { color: "error", noconfirm: true });
      }
      this.migrationLoading = false;
    },
    rulesFor(item) {
      return item.required ? [(v) => !!v || "Required"] : [];
    },
    async saveNewLab() {
      const { valid } = await this.$refs.formNewLab.validate();
      if (!valid) {
        this.$refs.confirmD.open("Validation Error", "Please fill in all required fields.", { color: "warning", noconfirm: true });
        return;
      }
      try {
        this.currentLab.PI = this.currentLab.Personnels[0].Initial;
        await lab.create(this.currentLab);
        this.$refs.operations?.refreshLabs();
        this.$refs.confirmD.open("Lab Created", "A new lab is created!<br>PI's account is created!<br>A sample study is created!", { color: "success", noconfirm: true });
        this.closeNewLab();
      } catch (error) {
        // Keep the form open so the entries can be corrected.
        const message = error?.response?.data?.error?.message;
        this.$refs.confirmD.open(
          "Lab not created",
          message === "Validation error"
            ? "That lab name, those PI initials or that email may already be in use."
            : "The lab could not be created.",
          { color: "error", noconfirm: true }
        );
      }
    },
    closeNewLab() {
      this.dialogNewLab = false;
      setTimeout(() => {
        this.currentLab = emptyLab();
      }, 300);
    },
    async saveGeneralTimezone() {
      this.generalSettingLoading = true;
      try {
        await systemSetting.updateSetting({ SettingKey: "GeneralTimezone", SettingValue: this.generalTimezone });
        this.$refs.confirmD.open("Success", "General timezone has been updated application-wide.", { color: "success", noconfirm: true });
      } catch (error) {
        this.$refs.confirmD.open("Error", "Failed to update general timezone.", { color: "error", noconfirm: true });
      }
      this.generalSettingLoading = false;
    },
    async loadGeneralTimezone() {
      try {
        const response = await systemSetting.getSettings("GeneralTimezone");
        if (response.data?.SettingValue) this.generalTimezone = response.data.SettingValue;
      } catch (error) {
        console.error("Failed to load general timezone:", error);
      }
    },
    async loadBrandingSettings() {
      this.brandingSettingLoading = true;
      try {
        this.brandingConfig = await brandingService.loadGlobalBrandingSettings();
      } catch (error) {
        console.error("Failed to load branding settings:", error);
        this.brandingConfig = { ...DEFAULT_BRANDING };
      }
      this.brandingSettingLoading = false;
    },
    async saveBrandingSettings() {
      this.brandingSettingLoading = true;
      try {
        for (const entry of brandingService.toSystemSettingEntries(this.brandingConfig)) {
          await systemSetting.updateSetting(entry);
        }
        this.brandingConfig = brandingService.normalizeBranding(this.brandingConfig);
        brandingService.applyBrandingToDocument(this.brandingConfig);
        this.$refs.confirmD.open("Success", "Branding settings have been updated.", { color: "success", noconfirm: true });
      } catch (error) {
        this.$refs.confirmD.open("Error", "Failed to update branding settings.", { color: "error", noconfirm: true });
      }
      this.brandingSettingLoading = false;
    },
    previewBrandingTitle() {
      brandingService.applyBrandingToDocument(this.brandingConfig);
    },
    async uploadGlobalBrandingAsset(assetType, fileOrList) {
      const file = Array.isArray(fileOrList) ? fileOrList[0] : fileOrList;
      if (!file) return;

      const loadingKey = assetType === "logo" ? "globalLogo" : "globalFavicon";
      this.brandingUploadLoading[loadingKey] = true;
      try {
        const assetUrl = await brandingService.uploadBrandingAsset({ assetType, scope: "global", file });
        if (assetType === "logo") {
          this.brandingConfig.logoUrl = assetUrl;
        } else {
          this.brandingConfig.faviconUrl = assetUrl;
          brandingService.applyBrandingToDocument(this.brandingConfig);
        }
      } catch (error) {
        const detail = error?.response?.data?.message || error?.message || "Unknown error";
        this.$refs.confirmD.open("Error", `Failed to upload branding image. ${detail}`, { color: "error", noconfirm: true });
      }
      this.brandingUploadLoading[loadingKey] = false;
    },
  },
};
</script>
