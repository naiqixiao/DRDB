<template>
  <v-card class="ds-card mb-6" variant="flat">
    <v-toolbar color="transparent" density="compact" class="px-2">
      <v-icon class="mr-2" color="primary">mdi-tune-variant</v-icon>
      <span class="text-subtitle-1 font-weight-bold text-primary">AI and reminder personalization</span>
      <v-spacer />
      <v-chip size="small" variant="tonal">All labs</v-chip>
    </v-toolbar>
    <v-divider />
    <v-card-text>
      <p class="text-body-2 mb-3">Saved changes take effect on this server immediately and override its environment defaults.
        Each lab can turn off openings under Email › Appearance.</p>
      <v-progress-linear v-if="busy === 'load'" indeterminate />
      <template v-if="fields.length">
        <v-alert v-if="fields[0].recovery" type="warning" variant="tonal" class="mb-3">
          The saved configuration could not be loaded. AI requests are disabled. Restore server defaults to resume setup.
        </v-alert>
        <v-expansion-panels variant="accordion">
          <v-expansion-panel v-for="group in groups" :key="group.title">
            <v-expansion-panel-title>
              <span class="font-weight-medium">{{ group.title }}</span>
              <span class="ml-3 text-caption text-medium-emphasis">{{ group.status }}</span>
            </v-expansion-panel-title>
            <v-expansion-panel-text>
              <p class="text-body-2 mb-4">{{ group.help }}</p>
              <v-row dense>
                <v-col v-for="field in fields.filter(f => group.keys.includes(f.key))" :key="field.key"
                  cols="12" :md="field.type === 'boolean' || field.type === 'url' ? 12 : 6">
                  <v-switch v-if="field.type === 'boolean'" v-model="draft[field.key]" color="primary"
                    :label="field.label" density="compact" hide-details />
                  <v-select v-else-if="field.type === 'provider'" v-model="draft[field.key]" :label="field.label"
                    :items="options(field)" variant="outlined" density="compact" hide-details />
                  <v-text-field v-else-if="field.type === 'secret'" v-model="draft[field.key]"
                    :label="field.label + (field.value ? ' · configured' : ' · not set')" autocomplete="new-password"
                    type="password" placeholder="Leave blank to keep existing key" variant="outlined" density="compact" hide-details />
                  <v-text-field v-else v-model="draft[field.key]" :label="field.label"
                    :type="field.type === 'number' ? 'number' : field.type" :min="field.min" :max="field.max"
                    variant="outlined" density="compact" hide-details />
                  <div class="text-caption text-medium-emphasis mb-2">{{ field.key }}{{ field.overridden ? ' · saved override' : '' }}</div>
                  <v-checkbox v-if="field.type === 'secret' && field.value" v-model="remove[field.key]"
                    label="Disable this key" density="compact" hide-details />
                </v-col>
              </v-row>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
        <v-alert v-if="draft.AI_EMAIL_ALLOW_REAL_DATA || draft.AI_FAMILY_SUMMARY_ALLOW_REAL_DATA"
          type="warning" variant="tonal" class="mt-3" density="compact">
          Real family information may go to the selected providers.<span v-if="inUse('groq')"> Groq is an external service.</span>
          Verify each destination and its approval before saving.
        </v-alert>
        <div class="d-flex flex-wrap align-center ga-2 mt-4">
          <v-btn color="primary" :disabled="!!busy || !dirty" :loading="busy === 'save'" @click="run('save')">Save AI settings</v-btn>
          <v-btn variant="tonal" :disabled="!!busy || dirty || !draft.AI_OPENING_ENABLED" :loading="busy === 'test'" @click="run('test')">Test opening provider</v-btn>
          <v-btn variant="text" :disabled="!!busy" @click="reset">Restore server defaults</v-btn>
        </div>
        <p class="text-caption mt-2">Enable and save AI wording to test a summer greeting. No family data is used and no email is sent.</p>
      </template>
      <v-alert v-if="message" :type="failed ? 'error' : 'success'" variant="tonal" class="mt-3" density="compact">{{ message }}</v-alert>
      <v-btn v-if="failed && !fields.length" variant="text" @click="run('load')">Retry</v-btn>
    </v-card-text>
  </v-card>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import api from "@/services/api";
import { refreshAiStatus } from "@/utils/aiStatus";

const fields = ref([]), draft = ref({}), remove = ref({});
const busy = ref(""), message = ref(""), failed = ref(false);
const endpoint = "jobs/ai-settings";
// Not offered for now. A provider already chosen stays listed, so it remains visible.
const HIDDEN_PROVIDERS = ["ollama", "groq"];
const inUse = provider => fields.value.some(f => f.type === "provider" && draft.value[f.key] === provider);
const options = field => [
  ...(field.fallback ? [] : [{ title: field.key === "AI_OPENING_PROVIDER" ? "Use email provider" : "Use default provider", value: "" }]),
  ...[{ title: "Local · OpenAI compatible", value: "local" }, { title: "Ollama", value: "ollama" }, { title: "Groq · cloud", value: "groq" }]
    .filter(o => !HIDDEN_PROVIDERS.includes(o.value) || draft.value[field.key] === o.value),
];
const groups = computed(() => {
  const d = draft.value;
  const email = d.AI_EMAIL_PROVIDER || d.AI_PROVIDER;
  return [
    { title: "Default provider", status: d.AI_PROVIDER, keys: ["AI_PROVIDER", "AI_TIMEOUT_MS"],
      help: "Features inherit this provider unless you select another. Timeout accepts 1,000–120,000 ms. AI_TIMEOUT_MS takes precedence over the older AI_EMAIL_TIMEOUT_MS." },
    { title: "Reminder openings", status: !d.EMAIL_OPENINGS_ENABLED ? "Off" : d.AI_OPENING_ENABLED ? d.AI_OPENING_PROVIDER || email : "Handwritten",
      keys: ["EMAIL_OPENINGS_ENABLED", "AI_OPENING_ENABLED", "AI_OPENING_PROVIDER", "AI_OPENING_SEASONAL_DAYS", "AI_OPENING_THANKS_DAYS"],
      help: "One birthday wish per child per birthday, one first welcome and one welcome back after each absence of 180 days or more. Seasonal greetings and repeat thanks wait at least the seasonal interval after any opening. Repeat thanks also have their own interval. Set each to 1–365 days. Counts are separate for each family and lab. AI only varies general greetings for families." },
    { title: "Email assistance", status: d.AI_EMAIL_ENABLED ? email : "Off", keys: ["AI_EMAIL_ENABLED", "AI_EMAIL_PROVIDER", "AI_EMAIL_ALLOW_REAL_DATA"],
      help: "Keep real data off for training records only. Reply guidance requires permission to process real data." },
    { title: "Family summaries", status: d.AI_FAMILY_SUMMARY_ENABLED ? d.AI_FAMILY_SUMMARY_PROVIDER || d.AI_PROVIDER : "Off",
      keys: ["AI_FAMILY_SUMMARY_ENABLED", "AI_FAMILY_SUMMARY_PROVIDER", "AI_FAMILY_SUMMARY_ALLOW_REAL_DATA"], help: "Real family data is controlled separately from email assistance." },
    ...["LOCAL_LLM", "OLLAMA", "GROQ"].map((prefix, i) => ({
      title: ["Local server", "Ollama", "Groq"][i], status: d[prefix + "_MODEL"],
      keys: fields.value.filter(f => f.key.startsWith(prefix + "_")).map(f => f.key),
      help: i === 2 ? "Groq processes requests in the cloud. Existing keys are never displayed." :
        "The endpoint, including host and port, can be edited here. Verify the destination before saving. Changing host, scheme or port disables both real-data permissions. Replace or disable any existing local key when moving the local endpoint."
    })).filter((group, i) => {
      const provider = ["local", "ollama", "groq"][i];
      return !HIDDEN_PROVIDERS.includes(provider) || inUse(provider);
    }),
  ];
});
const changes = computed(() => {
  const result = {};
  for (const f of fields.value) {
    const value = draft.value[f.key];
    if (f.type === "secret") {
      if (remove.value[f.key] || value) result[f.key] = remove.value[f.key] ? "" : value;
    } else if (value !== f.value) result[f.key] = f.type === "number" ? Number(value) : value;
  }
  return result;
});
const dirty = computed(() => Object.keys(changes.value).length > 0);
async function run(action, confirmDestinations = "") {
  busy.value = action;
  message.value = "";
  failed.value = false;
  try {
    if (action === "test") {
      const { data } = await api().post(endpoint + "/test", {}, { timeout: 125000 });
      message.value = "Summer example · " + data.example;
      return;
    }
    const { data } = action === "load" ? await api().get(endpoint)
      : await api().put(endpoint, { changes: action === "reset" ? {} : changes.value, reset: action === "reset", confirmDestinations });
    fields.value = data;
    if (action !== "load") refreshAiStatus(true);
    draft.value = Object.fromEntries(data.map(f => [f.key, f.type === "secret" ? "" : f.value]));
    remove.value = {};
    if (confirmDestinations) message.value = "Destination saved. Real family data is disabled for email and summaries. Verify the provider before enabling either permission.";
    else if (action !== "load") message.value = action === "reset" ? "Server defaults restored." : "AI settings saved.";
  } catch (error) {
    const response = error.response?.data;
    if (error.response?.status === 409 && response?.destinations && !confirmDestinations) {
      if (window.confirm(response.message + "\n\n" + response.destinations)) {
        await run(action, response.destinations);
      }
      return;
    }
    failed.value = true;
    message.value = error.response?.data?.message || "Unable to complete the request. Check the server and retry.";
  } finally { busy.value = ""; }
}
function reset() {
  if (window.confirm("Remove all saved AI overrides, including API keys, and use the server environment for all labs?")) run("reset");
}
onMounted(() => run("load"));
</script>
