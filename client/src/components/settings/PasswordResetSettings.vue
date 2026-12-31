<template>
  <SettingsCard title="Password security" icon="mdi-shield-key-outline">
    <p class="text-body-2 mb-3">
      Require everyone across all labs to choose a new DRDB password. This signs everyone out, including you.
    </p>
    <v-btn color="error" variant="tonal" prepend-icon="mdi-lock-reset" @click="open = true">
      Force password reset for everyone
    </v-btn>
    <v-dialog v-model="open" persistent max-width="560" scrollable aria-labelledby="reset-title">
      <v-card>
        <v-card-title id="reset-title" class="text-wrap">Reset passwords across all labs?</v-card-title>
        <v-card-text>
          <v-alert type="warning" variant="tonal" density="compact" class="mb-4">
            This cannot be undone. All nonretired accounts lose their current passwords and sessions.
            Inactive accounts stay inactive.
          </v-alert>
          <p class="text-body-2 mb-3">
            Set your own replacement password here so you can sign back in.
            Everyone else, including other Admins, must select <strong>Forgot your password?</strong>
            on the login page. No bulk email will be sent.
          </p>
          <v-checkbox v-model="ready" density="compact" hide-details class="mb-4"
            label="I’ve verified that password recovery emails arrive and will notify all labs." />
          <v-text-field v-model="current" type="password" label="Your current Admin password"
            autocomplete="current-password" variant="outlined" density="compact" />
          <v-text-field v-model="replacement" type="password" label="Your new Admin password"
            hint="At least 8 characters, up to 72 bytes." persistent-hint
            autocomplete="new-password" variant="outlined" density="compact" class="mb-2" />
          <v-text-field v-model="repeat" type="password" label="Confirm new Admin password"
            :error-messages="repeat && repeat !== replacement ? ['Passwords must match.'] : []"
            autocomplete="new-password" variant="outlined" density="compact" />
          <v-text-field v-model="confirmation" label="Type RESET ALL to confirm" autocomplete="off"
            variant="outlined" density="compact" hide-details />
          <v-alert v-if="error" type="error" class="mt-3" density="compact" role="alert">{{ error }}</v-alert>
        </v-card-text>
        <v-card-actions>
          <v-btn :disabled="busy" @click="close">Cancel</v-btn>
          <v-spacer />
          <v-btn color="error" variant="flat" :disabled="!valid" :loading="busy" @click="reset">
            Reset all passwords
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </SettingsCard>
</template>

<script setup>
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { useMainStore } from "@/stores/mainStore";
import login from "@/services/login";
import SettingsCard from "./SettingsCard.vue";

const router = useRouter();
const store = useMainStore();
const open = ref(false), ready = ref(false), busy = ref(false);
const current = ref(""), replacement = ref(""), repeat = ref(""), confirmation = ref(""), error = ref("");
const valid = computed(() => ready.value && current.value && replacement.value !== current.value &&
  [...replacement.value.trim()].length >= 8 && new TextEncoder().encode(replacement.value).length <= 72 &&
  replacement.value === repeat.value && confirmation.value === "RESET ALL");

function close() {
  open.value = ready.value = false;
  current.value = replacement.value = repeat.value = confirmation.value = error.value = "";
}

async function reset() {
  if (busy.value || !valid.value) return;
  busy.value = true;
  try {
    const { data } = await login.forcePasswordReset({
      currentPassword: current.value, newPassword: replacement.value, confirmation: confirmation.value,
    });
    close();
    store.clearAll();
    sessionStorage.setItem("drdb.resetCount", String(data.affected));
    await router.replace({ name: "Login" });
  } catch (err) {
    current.value = "";
    error.value = err.response?.data?.error || "Could not confirm the result. Check your sign-in before trying again.";
  } finally {
    busy.value = false;
  }
}
</script>
