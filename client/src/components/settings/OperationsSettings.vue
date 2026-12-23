<template>
  <SettingsCard title="Operations" icon="mdi-cog">
    <v-progress-linear v-if="loading" indeterminate />
    <v-alert v-if="error" type="error" density="compact" class="mb-3">{{ error }}
      <v-btn v-if="!ready" variant="text" @click="load">Retry</v-btn>
    </v-alert>
    <template v-if="ready">
        <v-row dense>
          <v-col cols="12" md="4">
            <div>
              <v-select :disabled="saving" v-model="form.parkingExcludedLabIds" :items="labItems" multiple chips clearable
                label="Parking-excluded labs" variant="outlined" density="compact" hide-details />
              <v-tooltip activator="parent" location="top">
                Visits by these labs appear on the shared parking board but do not count toward parking spots.
              </v-tooltip>
            </div>
          </v-col>
          <v-col cols="12" md="4">
            <div>
              <v-select :disabled="saving" v-model="form.familyEmailTrackingLabIds" :items="labItems" multiple chips clearable
                label="Family email tracking labs" variant="outlined" density="compact" hide-details />
              <v-tooltip activator="parent" location="top">
                Labs opted into the family email reply-tracking pilot. Sends and replies are recorded and
                rescanned for these labs only.
              </v-tooltip>
            </div>
          </v-col>
          <v-col cols="12" md="4">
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
        <p v-if="!valid" role="alert">Enter a whole number from 1 to 3650 days.</p>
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
import SettingsCard from "./SettingsCard.vue";
import systemSetting from "@/services/systemSetting";

const loading = ref(false), saving = ref(false), saved = ref(false), error = ref("");
const original = ref(null), form = ref({}), labItems = ref([]);
const ready = computed(() => !!original.value);
const changes = computed(() => Object.fromEntries(Object.entries(form.value)
  .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original.value?.[key]))));
const dirty = computed(() => Object.keys(changes.value).length > 0);
const valid = computed(() => {
  const days = changes.value.personnelAutoRetireInactiveDays;
  return days === undefined || (Number.isInteger(days) && days >= 1 && days <= 3650);
});

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const { data: { labs, ...settings } } = await systemSetting.getOperationsSettings();
    if (!Array.isArray(settings.parkingExcludedLabIds) || !Array.isArray(settings.familyEmailTrackingLabIds) ||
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
async function save() {
  if (!ready.value || saving.value || !dirty.value || !valid.value) return;
  saving.value = true;
  saved.value = false;
  error.value = "";
  try {
    await systemSetting.saveOperationsSettings(changes.value);
    original.value = JSON.parse(JSON.stringify(form.value));
    saved.value = true;
  } catch {
    error.value = "Could not save operations settings. Check the lab selections and try again.";
  } finally { saving.value = false; }
}
onMounted(load);
defineExpose({ refreshLabs: load });
</script>
