<template>
  <v-card class="ds-card mb-6" variant="flat">
    <v-toolbar color="transparent" density="compact" class="px-2">
      <v-icon class="mr-2" color="primary">mdi-database</v-icon>
      <span class="text-subtitle-1 font-weight-bold text-primary">Database connection</span>
    </v-toolbar>
    <v-divider />
    <v-card-text>
      <v-progress-linear v-if="busy === 'load'" indeterminate />
      <template v-if="settings">
        <div class="d-flex align-center flex-wrap ga-2 mb-3">
          <v-chip :color="settings.pending ? 'warning' : 'success'" size="small">
            {{ settings.pending ? "Restart pending" : "Running saved settings" }}
          </v-chip>
          <span>Saving changes the next startup. The running connection stays in use until restart.</span>
        </div>
        <v-table density="compact" class="mb-5">
          <thead><tr><th>Setting</th><th>Running</th><th>Saved for restart</th></tr></thead>
          <tbody>
            <tr v-for="field in settings.fields" :key="field.key">
              <th scope="row">{{ field.label }}</th>
              <td>{{ display(field, field.active) }}</td>
              <td>
                {{ display(field, field.value) }}
                <strong v-if="field.changed" class="ml-1">· Pending</strong>
                <small v-if="field.overridden" class="ml-2">Override</small>
              </td>
            </tr>
          </tbody>
        </v-table>
        <h3 class="text-subtitle-1 font-weight-bold mb-3">{{ restoring ? "Review environment defaults" : "Edit startup settings" }}</h3>
        <v-row dense>
          <v-col v-for="field in settings.fields" :key="field.key" cols="12" md="6">
            <v-select v-if="field.type === 'dialect'" v-model="draft[field.key]" :label="field.label"
              :disabled="locked" :items="['mariadb', 'mysql']" variant="outlined" density="compact" hide-details />
            <template v-else-if="field.type === 'secret'">
              <v-text-field v-if="restoring" :label="field.label" :model-value="display(field, field.baseline)"
                readonly variant="outlined" density="compact" hide-details />
              <template v-else>
                <v-text-field v-model="draft.DB_PASS" :disabled="locked || clearPassword"
                  label="Database password" autocomplete="new-password" type="password" variant="outlined"
                  density="compact" hide-details :placeholder="clearPassword ? 'No password' : 'Leave blank to keep the saved password'" />
                <v-checkbox v-if="field.value" v-model="clearPassword" :disabled="locked"
                  label="Use an empty password" density="compact" hide-details @update:model-value="draft.DB_PASS = ''" />
              </template>
            </template>
            <v-text-field v-else v-model="draft[field.key]" :label="field.label" :disabled="locked"
              :type="field.type === 'number' ? 'number' : 'text'" :min="field.min" :max="field.max"
              variant="outlined" density="compact" hide-details />
          </v-col>
        </v-row>
        <v-alert v-if="destinationChanged" type="warning" variant="tonal" density="compact" class="mt-3">
          Back up the database before switching destinations. For a new host or port, enter its password or choose an empty password.
        </v-alert>
        <div class="d-flex flex-wrap align-center ga-2 mt-4">
          <v-btn variant="tonal" :disabled="!!busy" :loading="busy === 'test'" @click="run('test')">Test connection</v-btn>
          <v-btn color="primary" :disabled="!!busy || !dirty || !tested" :loading="busy === 'save'" @click="save">
            {{ restoring ? "Save environment defaults" : "Save database settings" }}
          </v-btn>
          <v-btn variant="text" :disabled="!!busy" @click="edit(!restoring)">
            {{ restoring ? "Cancel restore" : "Restore environment defaults" }}
          </v-btn>
        </div>
        <p class="mt-3" role="status">{{ tested ? 'Connection test passed at ' + tested : 'Test the current values before saving.' }}</p>
      </template>
      <v-alert v-if="message" :type="failed ? 'error' : 'success'" variant="tonal" class="mt-3" density="compact">{{ message }}</v-alert>
      <v-btn v-if="failed && !busy" variant="text" @click="run('load')">Reload settings</v-btn>
      <details class="mt-4">
        <summary>Recover after a failed restart</summary>
        <p>Stop the backend. Move <code>server/data/db-settings.json</code> to a secure backup location
          (Docker uses <code>/app/data/db-settings.json</code>). Verify the server environment points to the
          intended database, then restart. Keep this file private because it can contain a password.</p>
      </details>
    </v-card-text>
  </v-card>
</template>

<script setup>
import { computed, onMounted, ref, watch } from "vue";
import api from "@/services/api";

const settings = ref(null), draft = ref({}), clearPassword = ref(false), restoring = ref(false);
const busy = ref(""), message = ref(""), failed = ref(false), tested = ref("");
const endpoint = "jobs/db-settings";
const locked = computed(() => !!busy.value || restoring.value);
const changes = computed(() => {
  const result = {};
  if (restoring.value) return result;
  for (const field of settings.value?.fields || []) {
    const value = draft.value[field.key];
    if (field.type === "secret") {
      if (clearPassword.value || value) result[field.key] = clearPassword.value ? "" : value;
    } else {
      const next = field.type === "number" ? Number(value) : value;
      if (next !== field.value) result[field.key] = next;
    }
  }
  return result;
});
const destinationChanged = computed(() => settings.value?.fields.some(field =>
  ["DB_HOST", "DB_PORT", "DB_NAME"].includes(field.key) && String(draft.value[field.key]) !== String(field.value)));
const dirty = computed(() => restoring.value || Object.keys(changes.value).length > 0);
const display = (field, value) => field.type === "secret" ? (value ? "Configured" : "Not set") : value;
watch([draft, clearPassword, restoring], () => {
  tested.value = message.value = "";
  failed.value = false;
}, { deep: true, flush: "sync" });

function edit(reset) {
  if (reset && dirty.value && !window.confirm("Discard unsaved changes and review environment defaults?")) return;
  restoring.value = reset;
  clearPassword.value = false;
  draft.value = Object.fromEntries(settings.value.fields.map(f =>
    [f.key, f.type === "secret" ? "" : reset ? f.baseline : f.value]));
}

function save() {
  if (!tested.value || !dirty.value || busy.value) return;
  const d = draft.value;
  if ((destinationChanged.value || restoring.value) &&
      !window.confirm(`Use ${d.DB_HOST}:${d.DB_PORT}/${d.DB_NAME} after restart? Confirm this is the intended database.`)) return;
  run("save");
}

async function run(action) {
  busy.value = action;
  message.value = tested.value = "";
  failed.value = false;
  try {
    const body = { changes: changes.value, reset: restoring.value, revision: settings.value?.revision };
    const options = { timeout: 20000 };
    if (action === "test") {
      await api().post(endpoint + "/test", body, options);
    } else {
      const { data } = action === "load" ? await api().get(endpoint)
        : await api().put(endpoint, { ...body, confirmDestination: destinationChanged.value }, options);
      settings.value = data;
      edit(false);
      if (action === "save") message.value = data.pending ? "Saved. Restart the backend to apply changes." : "Saved. No restart needed.";
    }
    if (action !== "load") tested.value = new Date().toLocaleTimeString();
  } catch (error) {
    failed.value = true;
    message.value = error.response?.data?.message || "Unable to complete the request. Reload settings and try again.";
  } finally { busy.value = ""; }
}
onMounted(() => run("load"));
</script>

<style scoped>
td { overflow-wrap: anywhere; }
summary { color: #1e40af; cursor: pointer; font-weight: 600; }
summary:focus-visible { outline: 2px solid currentColor; }
</style>
