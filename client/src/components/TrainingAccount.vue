<template>
  <v-card class="ds-card mb-6" variant="flat">
    <v-toolbar color="transparent" density="compact" class="px-2">
      <v-icon class="mr-2" color="primary">mdi-google</v-icon>
      <span
        class="text-subtitle-1 font-weight-bold"
        style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))"
      >
        Training Google Account
      </span>
      <v-spacer></v-spacer>
      <v-chip v-if="sendAs || email" size="x-small" variant="tonal" color="success">
        <v-icon start size="12">mdi-check-circle</v-icon>Connected
      </v-chip>
      <v-chip v-else size="x-small" variant="tonal" color="default">Optional</v-chip>
    </v-toolbar>
    <v-divider></v-divider>
    <v-card-text>
      <p class="text-body-2 mb-3 text-muted">
        Connect a dedicated mailbox for this lab. Basic training works without Google. Keep production
        calendars and Drive folders private.
      </p>
      <v-text-field
        hide-details
        label="Training sender (default send-as)"
        :model-value="sendAs || email"
        readonly
        placeholder="No account is connected"
        variant="outlined"
        density="compact"
        prepend-inner-icon="mdi-email-outline"
        class="mb-4"
        bg-color="textbackground"
      ></v-text-field>
      <v-alert v-if="jobs.length" type="warning" variant="tonal" density="compact" class="mb-3">
        <strong>Pending Google cleanup</strong>
        <p>Trainees can continue working. Cleanup retries every 10 minutes. Keep this account connected.</p>
        <div v-for="job in jobs" :key="job.id">
          Session #{{ job.id }} · {{ job.attempts }} attempts · {{ job.error || "Waiting for cleanup" }}
        </div>
        <v-btn variant="text" size="small" :disabled="loading" @click="run('status')"
          >Refresh cleanup status</v-btn
        >
      </v-alert>
      <v-alert v-if="message" class="mb-3" density="compact" :type="failed ? 'error' : 'success'" variant="tonal">{{
        message
      }}</v-alert>
      <div class="d-flex flex-wrap" style="gap: 8px">
        <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-google" :loading="loading" @click="connect">{{
          email ? "Reconnect" : "Connect training account"
        }}</v-btn>
        <v-btn v-if="email" color="primary" variant="tonal" size="small" prepend-icon="mdi-check-network-outline" :disabled="loading" @click="run('test')">Test connection</v-btn>
        <v-btn v-if="email" color="error" variant="tonal" size="small" prepend-icon="mdi-link-off" :disabled="loading || !!jobs.length" @click="disconnect"
          >Disconnect</v-btn
        >
      </div>
    </v-card-text>
  </v-card>
</template>
<script setup>
import { ref, onMounted, onBeforeUnmount } from "vue";
import api from "@/services/api";
const jobs = ref([]),
  email = ref(""),
  sendAs = ref(""),
  message = ref(""),
  failed = ref(false),
  loading = ref(false);
let popup;
async function run(action, details = {}) {
  loading.value = true;
  message.value = "";
  try {
    const { data } = await api().post("training/google", { action, ...details });
    failed.value = false;
    if (data.url) return data.url;
    if (data.cleanup) jobs.value = data.cleanup;
    email.value = data.email;
    sendAs.value = data.sendAs || data.email || "";
    if (action !== "status")
      message.value = email.value ? "Training account connected." : "Training account disconnected.";
  } catch (e) {
    failed.value = true;
    message.value = e.response?.data?.message || "Could not reach the server.";
  } finally {
    loading.value = false;
  }
}
async function connect() {
  popup = window.open("about:blank", "trainingOAuth", "width=560,height=740");
  if (!popup) {
    failed.value = true;
    message.value = "Allow pop-ups to connect Google.";
    return;
  }
  const url = await run("connect");
  if (url) popup.location.href = url;
  else popup.close();
}
function receive(event) {
  if (
    !popup ||
    event.source !== popup ||
    event.origin !== location.origin ||
    event.data?.type !== "TRAINING_OAUTH_CODE"
  )
    return;
  popup = null;
  run("finish", { code: event.data.code, state: event.data.state });
}
function disconnect() {
  if (window.confirm("Disconnect the training Google account for this lab?")) run("disconnect");
}
onMounted(() => {
  window.addEventListener("message", receive);
  run("status");
});
onBeforeUnmount(() => window.removeEventListener("message", receive));
</script>
