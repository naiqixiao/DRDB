<template>
  <ConfirmDlg ref="confirmD" />

  <v-chip-group v-if="canConfigure" v-model="section" mandatory color="primary" class="mb-3">
    <v-chip value="appearance" filter>Appearance</v-chip>
    <v-chip value="templates" filter>Templates</v-chip>
    <v-chip value="test" filter>Send a test</v-chip>
  </v-chip-group>

  <v-window v-model="section">
    <v-window-item v-if="canConfigure" value="appearance">
      <SettingsCard title="Personal openings" icon="mdi-hand-wave-outline" class="mb-4">
        <template #actions>
          <v-chip v-if="emailOpenings !== null" :color="emailOpenings ? 'success' : 'warning'" size="small" variant="tonal">{{ emailOpenings ? "On" : "Off" }}</v-chip>
        </template>
        <v-switch :model-value="emailOpenings === true" color="primary" hide-details density="compact"
          label="Add a short personal opening to reminders" :loading="openingsSaving"
          :disabled="emailOpenings === null || openingsSaving" @update:model-value="saveOpenings" />
        <p class="text-caption text-medium-emphasis">
          Adds a warm line after the greeting in parent reminders and researcher reminders: a welcome for
          first visits, a birthday wish, seasonal wishes through the year, and encouragement for new
          student researchers. See examples under Send a test.
        </p>
        <v-alert v-if="openingsError" type="error" variant="tonal" density="compact" class="mt-3">
          {{ openingsError }}
          <template #append><v-btn variant="text" size="small" @click="loadOpenings">Retry</v-btn></template>
        </v-alert>
      </SettingsCard>
      <LabEmailAppearance v-if="store.lab" :key="store.lab" :lab-id="store.lab" :lab-name="store.labName" @saved="previewVersion++" />
    </v-window-item>

    <v-window-item value="templates">
      <SettingsCard title="Email Templates" icon="mdi-file-document-edit-outline">
        <v-row dense>
          <v-col v-for="item in templates" :key="item.field" cols="12" md="6">
            <v-textarea v-model="draft[item.field]" :label="item.label" :placeholder="item.placeholder" persistent-placeholder
              variant="outlined" density="compact" no-resize rows="4" hide-details :disabled="!canManageLab" class="mb-2" />
          </v-col>
        </v-row>
        <div class="d-flex align-center ga-3 mt-2">
          <v-btn color="primary" prepend-icon="mdi-content-save" :loading="saving" :disabled="!canManageLab || !dirty" @click="saveTemplates">Save templates</v-btn>
          <v-btn variant="text" :disabled="saving || !dirty" @click="resetDraft">Discard changes</v-btn>
          <span v-if="dirty" class="text-caption text-medium-emphasis">Unsaved changes</span>
        </div>
      </SettingsCard>
    </v-window-item>

    <v-window-item v-if="canConfigure" value="test">
      <LabReminderTests v-if="store.lab" :key="store.lab" :lab-id="store.lab" :branding-version="previewVersion" />
    </v-window-item>
  </v-window>
</template>

<script>
import lab from "@/services/lab";
import jobsService from "@/services/jobs";
import SettingsCard from "@/components/settings/SettingsCard.vue";
import LabEmailAppearance from "@/components/LabEmailAppearance.vue";
import LabReminderTests from "@/components/LabReminderTests.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import { useMainStore } from "@/stores/mainStore";

// form field (lab column) -> store key
const STORE_KEYS = {
  EmailOpening: "emailOpening",
  EmailClosing: "emailClosing",
  TYEmail: "tyEmailClosing",
  TransportationInstructions: "transportationInstructions",
};

export default {
  name: "SettingsEmailTab",
  components: { SettingsCard, LabEmailAppearance, LabReminderTests, ConfirmDlg },
  props: {
    canManageLab: Boolean,
    // Appearance, openings and test sends are limited to Admin, PI and Lab manager.
    canConfigure: Boolean,
  },
  setup() {
    return { store: useMainStore() };
  },
  data() {
    return {
      section: this.canConfigure ? "appearance" : "templates",
      draft: {},
      saving: false,
      emailOpenings: null,
      openingsSaving: false,
      openingsError: "",
      previewVersion: 0,
      templates: [
        { label: "Email Opening", field: "EmailOpening", placeholder: "The opening sentence to parents" },
        { label: "Email Closing", field: "EmailClosing", placeholder: "The closing sentence to parents. It usually mentions how the parents can reach the lab." },
        { label: "Thank You Email", field: "TYEmail", placeholder: "A paragraph shown at the bottom of thank you emails." },
        { label: "Transportation Instructions", field: "TransportationInstructions", placeholder: "Instructions for how to come to the lab." },
      ],
    };
  },
  computed: {
    dirty() {
      return Object.entries(STORE_KEYS).some(([field, key]) => (this.draft[field] || "") !== (this.store[key] || ""));
    },
  },
  created() {
    this.resetDraft();
    if (this.canConfigure) this.loadOpenings();
  },
  methods: {
    resetDraft() {
      this.draft = Object.fromEntries(Object.entries(STORE_KEYS).map(([field, key]) => [field, this.store[key]]));
    },
    async saveTemplates() {
      this.saving = true;
      try {
        // LabName is only used by the server's activity log.
        await lab.update({ ...this.draft, LabName: this.store.labName });
        this.store.setEmailOpening(this.draft.EmailOpening);
        this.store.setEmailClosing(this.draft.EmailClosing);
        this.store.setTYEmailClosing(this.draft.TYEmail);
        this.store.setTransportationInstructions(this.draft.TransportationInstructions);
        this.previewVersion++;
        this.$refs.confirmD.open("Updated", "Email templates are updated!", { color: "success", noconfirm: true });
      } catch (error) {
        console.log(error);
        this.$refs.confirmD.open("Error", "Failed to update email templates.", { color: "error", noconfirm: true });
      }
      this.saving = false;
    },
    async loadOpenings() {
      this.openingsError = "";
      try {
        const { data } = await jobsService.getScheduledJobs();
        if (typeof data.emailOpenings !== "boolean") throw new Error("missing");
        this.emailOpenings = data.emailOpenings;
      } catch {
        this.openingsError = "The openings setting is unavailable.";
      }
    },
    async saveOpenings(enabled) {
      if (this.openingsSaving || this.emailOpenings === null) return;
      this.openingsSaving = true;
      this.openingsError = "";
      try {
        const { data } = await jobsService.updateEmailOpenings(enabled);
        this.emailOpenings = data.emailOpenings;
        this.previewVersion++;
      } catch {
        this.emailOpenings = null;
        this.openingsError = "Could not confirm the setting.";
      } finally {
        this.openingsSaving = false;
      }
    },
  },
};
</script>
