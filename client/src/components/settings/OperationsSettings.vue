<template>
  <SettingsCard title="Operations" icon="mdi-cog">
    <v-progress-linear v-if="loading" indeterminate />
    <v-alert v-if="error" type="error" density="compact" class="mb-3">{{ error }}
      <v-btn v-if="!ready" variant="text" @click="load">Retry</v-btn>
    </v-alert>
    <template v-if="ready">
        <h3 class="text-subtitle-1 font-weight-bold mb-3">Session security</h3>
        <v-select v-model="form.sessionIdleMinutes" :items="idleOptions" :disabled="saving"
          label="Auto-logout after inactivity" variant="outlined" density="compact"
          style="max-width: 360px" hide-details />
        <p class="text-body-2 text-medium-emphasis mt-2">
          Applies to all labs at sign-in or the next activity renewal. Users get a two-minute warning and can choose Stay signed in.
        </p>
        <v-divider class="my-4" />
        <h3 class="text-subtitle-1 font-weight-bold">Parking board</h3>
        <v-row dense align="center" class="mb-2">
          <v-col cols="12" md="4">
            <v-switch v-model="form.parkingEnabled" @update:model-value="saveSwitch('parkingEnabled')" :disabled="saving" color="primary" density="compact"
              label="Enable parking board" hint="Turning this off also removes the floating button." persistent-hint />
          </v-col>
          <v-col cols="12" md="4">
            <v-switch v-model="form.parkingOnLogin" @update:model-value="saveSwitch('parkingOnLogin')" :disabled="parkingDisabled" color="primary" density="compact"
              label="Show on login page" hint="When enabled, anyone can view visits before signing in." persistent-hint />
          </v-col>
          <v-col cols="12" md="4">
            <v-text-field :model-value="form.parkingSpots" @update:model-value="form.parkingSpots = Number($event)"
              :disabled="saving || (!form.parkingEnabled && validSpots)" type="number" min="1" step="1"
              label="Number of parking spots" variant="outlined" density="compact"
              :error-messages="validSpots ? [] : ['Enter a positive whole number.']" />
          </v-col>
          <v-col cols="12" md="6">
            <v-select v-model="form.parkingHiddenLabIds" :disabled="parkingDisabled" :items="labItems" multiple chips clearable
              label="Hidden labs" variant="outlined" density="compact" hint="Remove these labs from both boards and spot counts." persistent-hint />
          </v-col>
          <v-col cols="12" md="6">
            <div>
              <v-select :disabled="parkingDisabled" v-model="form.parkingExcludedLabIds" :items="labItems" multiple chips clearable
                label="Labs with separate parking" variant="outlined" density="compact" hint="Show visits without counting them toward capacity." persistent-hint />
              <v-tooltip activator="parent" location="top">
                Visits by these labs appear on the shared parking board but do not count toward parking spots.
              </v-tooltip>
            </div>
          </v-col>
        </v-row>
        <v-divider class="my-4" />
        <v-row dense>
          <v-col cols="12" md="6">
            <div>
              <v-select :disabled="saving" v-model="form.familyEmailTrackingLabIds" :items="labItems" multiple chips clearable
                label="Family email tracking labs" variant="outlined" density="compact" hide-details />
              <v-tooltip activator="parent" location="top">
                Labs opted into the family email reply-tracking pilot. Sends and replies are recorded and
                rescanned for these labs only.
              </v-tooltip>
            </div>
          </v-col>
          <v-col cols="12" md="6">
            <div>
              <v-text-field :disabled="saving" v-model.number="form.personnelAutoRetireInactiveDays" type="number" min="1" max="3650"
                label="Auto-retire after inactivity (days)" variant="outlined" density="compact" hide-details />
              <v-tooltip activator="parent" location="top">
                The nightly job retires non-PI, non-Admin accounts with no recorded login for this many days.
                Accounts without a recorded login are never auto-retired.
              </v-tooltip>
            </div>
          </v-col>
        </v-row>
        <p v-if="original.personnelAutoRetireInactiveDays > 3650" class="text-caption">The existing environment threshold is preserved until you change it.</p>
        <p v-if="!validDays" role="alert">Enter a whole number from 1 to 3650 days.</p>
        <div class="d-flex align-center justify-end ga-3 mt-3">
          <span v-if="saved && !dirty" role="status">Operations settings saved.</span>
          <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-content-save"
            :disabled="!dirty || !valid" :loading="saving" @click="save">Save Operations</v-btn>
        </div>
    </template>
  </SettingsCard>
</template>
<script setup>
import { computed, onMounted, ref } from "vue";
import { applyParkingSettings } from "@/services/parking";
import SettingsCard from "./SettingsCard.vue";
import systemSetting from "@/services/systemSetting";

const idleOptions = [5, 10, 15, 30, 45, 60, 120].map(value => ({ value, title: value + " minutes" }));
const loading = ref(false), saving = ref(false), saved = ref(false), error = ref("");
const original = ref(null), form = ref({}), labItems = ref([]);
const ready = computed(() => !!original.value);
const changes = computed(() => Object.fromEntries(Object.entries(form.value)
  .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original.value?.[key]))));
const dirty = computed(() => Object.keys(changes.value).length > 0);
const parkingDisabled = computed(() => saving.value || !form.value.parkingEnabled);
const validSpots = computed(() => Number.isSafeInteger(form.value.parkingSpots) && form.value.parkingSpots > 0);
const valid = computed(() => validDays.value && validSpots.value);
const validDays = computed(() => {
  const days = changes.value.personnelAutoRetireInactiveDays;
  return days === undefined || (Number.isInteger(days) && days >= 1 && days <= 3650);
});

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const { data: { labs, ...settings } } = await systemSetting.getOperationsSettings();
    if (!idleOptions.some(item => item.value === settings.sessionIdleMinutes) ||
        typeof settings.parkingEnabled !== "boolean" || typeof settings.parkingOnLogin !== "boolean" ||
        !Number.isSafeInteger(settings.parkingSpots) || !Array.isArray(settings.parkingHiddenLabIds) ||
        !Array.isArray(settings.parkingExcludedLabIds) || !Array.isArray(settings.familyEmailTrackingLabIds) ||
        !Number.isInteger(settings.personnelAutoRetireInactiveDays)) throw new Error("Incomplete settings");
    labItems.value = labs.map(lab => ({ title: lab.LabName, value: lab.id }));
    if (!ready.value) {
      original.value = settings;
      form.value = structuredClone(settings);
    }
  } catch {
    error.value = "Could not load operations settings. Reload before saving.";
    original.value = null;
  } finally { loading.value = false; }
}
// Parking switches take effect at once. Other edits still wait for Save Operations.
async function saveSwitch(key) {
  const value = form.value[key];
  saving.value = true;
  saved.value = false;
  error.value = "";
  try {
    await systemSetting.saveOperationsSettings({ [key]: value });
    original.value[key] = value;
    applyParkingSettings(original.value);
    saved.value = true;
  } catch {
    form.value[key] = original.value[key];
    error.value = "Could not save the parking setting. Try again.";
  } finally { saving.value = false; }
}
async function save() {
  if (!ready.value || saving.value || !dirty.value || !valid.value) return;
  saving.value = true;
  saved.value = false;
  error.value = "";
  try {
    await systemSetting.saveOperationsSettings(changes.value);
    applyParkingSettings(form.value);
    original.value = JSON.parse(JSON.stringify(form.value));
    saved.value = true;
  } catch {
    error.value = "Could not save operations settings. Please try again.";
  } finally { saving.value = false; }
}
onMounted(load);
defineExpose({ refreshLabs: load });
</script>
