<template>
  <v-app>
    <v-main>
      <v-container class="fill-height justify-center">
        <v-card class="ds-card elevation-4 pa-6" max-width="520" width="100%">
          <h1 class="text-h5 font-weight-bold text-primary mb-4">Connect Google Account</h1>

          <v-alert v-if="error || !code" type="error" variant="tonal" density="compact">
            {{ error ? 'Google sign-in could not be completed. Try again from Settings.' : 'No authorization code was received. Try again from Settings.' }}
          </v-alert>
          <v-alert v-else-if="sent" type="success" variant="tonal" density="compact">
            The authorization code was sent to DRDB. This window will close automatically.
          </v-alert>
          <template v-else>
            <p class="text-body-2 text-muted mb-4">Copy the authorization code and paste it in Settings.</p>
            <div class="d-flex align-start ga-2">
              <v-textarea
                :model-value="code"
                label="Authorization code"
                variant="outlined"
                density="compact"
                rows="2"
                auto-grow
                readonly
                hide-details
              />
              <v-tooltip text="Copy authorization code" location="top">
                <template #activator="{ props }">
                  <v-btn v-bind="props" icon="mdi-content-copy" variant="tonal" color="primary"
                    aria-label="Copy authorization code" @click="copyCode" />
                </template>
              </v-tooltip>
            </div>
            <p v-if="copyStatus" class="text-body-2 mt-2" role="status">{{ copyStatus }}</p>
          </template>
        </v-card>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup>
import { onMounted, ref } from 'vue';

const params = new URLSearchParams(window.location.search);
const code = params.get('code');
const error = params.get('error');
if (window.location.search) {
  window.history.replaceState(window.history.state, '', window.location.pathname);
}
const sent = ref(false);
const copyStatus = ref('');

onMounted(() => {
  if (error || !code || !window.opener || window.opener.closed) return;
  try {
    const state = params.get('state');
    const type = state?.startsWith('training-') ? 'TRAINING_OAUTH_CODE' : 'GOOGLE_OAUTH_CODE';
    window.opener.postMessage({ type, code, state }, window.location.origin);
    sent.value = true;
    setTimeout(() => window.close(), 2000);
  } catch {
    // The code remains available to copy if the popup cannot reach its opener.
  }
});

async function copyCode() {
  try {
    await navigator.clipboard.writeText(code);
    copyStatus.value = 'Code copied.';
  } catch {
    copyStatus.value = 'Could not copy automatically. Select and copy the code above.';
  }
}
</script>
