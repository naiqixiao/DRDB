<template>
  <v-container v-if="!ready || active" fluid class="py-2">
    <div class="d-flex align-center flex-wrap ga-2 mb-4">
      <v-chip color="deep-orange-darken-2" variant="flat" prepend-icon="mdi-school-outline">In training</v-chip>
      <span v-if="session?.level">{{
        session.level === "basic" ? "Families and appointments" : session.simulatedEmail
      }}</span>
      <v-spacer />
      <GuideLink v-if="session" label="All guides" variant="text" />
      <v-btn v-if="session" variant="text" :href="guide" target="_blank" rel="noopener">Training guide</v-btn>
      <v-btn variant="text" :disabled="busy" @click="refresh">{{
        !ready && error ? "Retry connection" : "Refresh"
      }}</v-btn>
      <v-btn v-if="session?.status === 'active'" variant="text" :disabled="busy" @click="execute('pause')"
        >Pause</v-btn
      >
      <v-btn
        v-if="session && session.status !== 'obsolete'"
        variant="outlined"
        :disabled="busy"
        @click="confirm = 'reset'"
        >Reset</v-btn
      >
      <v-btn v-if="session" color="error" variant="tonal" :disabled="busy" @click="confirm = 'end'"
        >End training</v-btn
      >
      <v-btn variant="text" @click="emit('logout')">Sign out</v-btn>
    </div>
    <v-progress-linear v-if="busy || session?.busy" indeterminate color="primary" />
    <v-alert v-if="error || session?.lastError" type="error" variant="tonal" class="my-4">{{
      error || session.lastError
    }}</v-alert>
    <p v-if="session?.expiresAt" class="text-body-2 mb-4">
      Fictional records · Email drafts stay in practice · {{ store.labName }} · Expires
      {{ new Date(session.expiresAt).toLocaleString() }}
    </p>
    <TrainingAccount
      v-if="
        session?.level === 'full' &&
          (session.lastError || session.status === 'failed') &&
          store.role === 'Admin'
      "
    />
    <TrainingContext
      v-if="session?.status === 'active' && session.workspace?.curriculum"
      :key="session.id"
      :session="session"
      :connected="connected"
      :execute="execute"
      :busy="busy || session.busy"
    />
    <TrainingExercises
      v-else-if="session?.workspace"
      :key="session.id"
      :workspace="session.workspace"
      :email-available="connected"
      :session-id="session.id"
      :busy="busy || session.busy"
      @act="input => execute('action', input)"
    />
    <v-alert v-else-if="session" type="info" variant="tonal">
      {{
        session.status === "obsolete"
          ? "This attempt belongs to an older training version or a previous lab. End training to return to work."
          : session.status === "failed"
          ? "End training to return to work. Your trainer can help if you need to restart."
          : session.busy
          ? "Training is being prepared. This page will refresh automatically."
          : "This session is unavailable. End or reset it to continue."
      }}
    </v-alert>
  </v-container>
  <v-dialog v-model="dialog" max-width="550" :persistent="busy">
    <v-card class="pa-6">
      <h2>{{ session ? "Resume practice" : "Start training" }}</h2>
      <p class="my-3">
        Practice managing fictional families, schedules and appointments using your lab’s study rules. Use
        invented details only. Each person has a private workspace.
      </p>
      <v-alert v-if="error" type="error" variant="tonal" class="mb-3">{{ error }}</v-alert>
      <p v-if="!session">
        Add a family, check study eligibility, schedule a visit and handle changes. You can complete every
        exercise here without sending email.
      </p>
      <p v-else>Progress saved until {{ new Date(session.expiresAt).toLocaleString() }}.</p>
      <a class="mt-3" :href="guide" target="_blank" rel="noopener">Open the illustrated training guide ↗</a>
      <v-card-actions class="mt-4 flex-wrap">
        <v-btn v-if="session" color="error" @click="confirm = 'end'">End training</v-btn>
        <v-spacer /><v-btn :disabled="busy" @click="dialog = false">Cancel</v-btn>
        <v-btn
          color="primary"
          variant="flat"
          :loading="busy"
          @click="session ? execute('resume') : execute('start')"
          >{{ session ? "Resume" : "Start training" }}</v-btn
        >
      </v-card-actions>
    </v-card>
  </v-dialog>
  <v-dialog :model-value="!!confirm" max-width="480" persistent>
    <v-card class="pa-6">
      <h2>{{ confirm === "reset" ? "Reset practice data?" : "End training?" }}</h2>
      <p class="my-4">
        This removes your practice families and appointments. Lab trainers can still see your exercise
        progress and completion dates. Delivered emails remain in your inbox.
      </p>
      <v-card-actions
        ><v-spacer /><v-btn @click="confirm = ''">Keep practicing</v-btn>
        <v-btn color="error" variant="flat" @click="execute(confirm)">{{
          confirm === "reset" ? "Reset" : "End training"
        }}</v-btn></v-card-actions
      >
    </v-card>
  </v-dialog>
</template>
<script setup>
import GuideLink from "@/components/GuideLink.vue";
import { computed, ref, onMounted, onBeforeUnmount } from "vue";
import api from "@/services/api";
import { useMainStore } from "@/stores/mainStore";
import TrainingAccount from "./TrainingAccount.vue";
import TrainingContext from "./TrainingContext.vue";
import TrainingExercises from "./TrainingExercises.vue";
const store = useMainStore();
const guide = import.meta.env.BASE_URL + "guides/training-mode-guide.html";
const emit = defineEmits(["state", "logout"]);
const ready = ref(false),
  session = ref(null),
  busy = ref(false),
  error = ref(""),
  connected = ref(false);
const dialog = ref(false),
  confirm = ref("");
const active = computed(() => session.value && session.value.status !== "paused");
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("drdb-training") : null;
let timer,
  stopped = false,
  refreshPending = false;
const message = e => e.response?.data?.message || "Cannot reach training. Refresh and try again.";
function apply(data) {
  if (stopped) return;
  if (session.value?.id !== data.session?.id) confirm.value = "";
  session.value = data.session;
  connected.value = data.connected;
  ready.value = true;
  if (active.value) dialog.value = false;
  if (
    data.session &&
    !data.session.workspace &&
    !data.session.busy &&
    data.session.status === "paused" &&
    Date.parse(data.session.expiresAt) <= Date.now()
  )
    error.value = "Training expired. End the session to start again.";
  emit("state", data.session?.status);
}
// Ask for just the session identity when a full workspace cannot load.
// Never infer working access from a network failure or cached state.
async function readStatus() {
  try {
    const { data } = await api().get("training/status", { timeout: 10000 });
    if (!data || !Object.hasOwn(data, "session")) throw new Error("Invalid training status");
    error.value = "";
    apply(data);
  } catch (e) {
    if (stopped || [401, 403].includes(e.response?.status)) throw e;
    const { data } = await api().get("training/access", { timeout: 5000 });
    if (!data || !(data.session === null || (data.session?.id && data.session.status))) throw e;
    if (!data.session || data.session.status === "paused") {
      error.value = "";
      apply(data);
      return;
    }
    if (session.value?.id !== data.session.id || session.value.status !== data.session.status) apply(data);
    error.value = "Could not load the full training session. Refresh or end training to return to work.";
  }
}
function unavailable() {
  if (stopped || active.value) return;
  ready.value = false;
  dialog.value = false;
  emit("state", "unavailable");
}
async function refresh() {
  if (busy.value) {
    refreshPending = true;
    return;
  }
  busy.value = true;
  try {
    await readStatus();
  } catch (e) {
    unavailable();
    error.value = message(e);
  } finally {
    busy.value = false;
    flush();
  }
}
function flush() {
  if (refreshPending && !stopped) {
    refreshPending = false;
    refresh();
  }
}
function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")
  ).join("");
}
async function execute(path, body = {}) {
  if (busy.value) return;
  confirm.value = "";
  busy.value = true;
  error.value = "";
  try {
    const headers = session.value ? { "X-Training-Session": String(session.value.id) } : {};
    const data = { ...body, operationId: requestId(), revision: session.value?.workspace?.revision };
    const result = await api().request({
      method: path === "end" ? "delete" : "post",
      url: "training/" + (path === "end" ? "" : path),
      headers,
      data,
      timeout: 120000
    });
    apply(result.data);
    channel?.postMessage(store.userID);
    dialog.value = false;
    return result.data;
  } catch (e) {
    const issue = message(e);
    try {
      await readStatus();
    } catch {
      unavailable();
    }
    error.value = issue;
    if (ready.value && !session.value && ["start", "reset"].includes(path)) dialog.value = true;
    if (path === "action") return { error: issue };
  } finally {
    busy.value = false;
    flush();
  }
}
function focus() {
  if (!document.hidden) refresh();
}
onMounted(() => {
  refresh();
  if (channel)
    channel.onmessage = event => {
      if (event.data === store.userID) refresh();
    };
  document.addEventListener("visibilitychange", focus);
  timer = setInterval(() => {
    if (
      !busy.value &&
      (!ready.value ||
        (session.value?.status === "active" && !session.value.workspace) ||
        session.value?.busy ||
        session.value?.workspace?.awaiting ||
        (session.value?.workspace && Date.parse(session.value.expiresAt) <= Date.now()))
    )
      refresh();
  }, 8000);
});
onBeforeUnmount(() => {
  stopped = true;
  clearInterval(timer);
  channel?.close();
  document.removeEventListener("visibilitychange", focus);
});
defineExpose({
  open() {
    dialog.value = true;
    refresh();
  }
});
</script>
