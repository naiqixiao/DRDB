<template>
  <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">
    {{ error }}
    <template #append><v-btn variant="text" size="small" @click="load">Retry</v-btn></template>
  </v-alert>
  <v-progress-linear v-if="loading" indeterminate color="primary" class="mb-4" />
  <v-btn v-if="!loaded && !loading" variant="tonal" @click="load">Retry</v-btn>

  <template v-if="loaded">
    <v-alert v-if="systemEnabled === false" type="warning" variant="tonal" density="compact" class="mb-4">
      Texting is off for the whole system, so no texts will be sent.
    </v-alert>
    <v-alert v-if="!providerReady" type="warning" variant="tonal" density="compact" class="mb-4">
      The text provider is not set up yet.
    </v-alert>
    <v-alert v-if="!webhookReady" type="warning" variant="tonal" density="compact" class="mb-4">
      Signed webhooks need a public HTTPS address, Twilio account SID and auth token. Configure them before enabling family sends.
    </v-alert>
    <v-alert v-if="syncStale" type="warning" variant="tonal" density="compact" class="mb-4">
      Synchronization is stale. Texts are paused until opt-outs have been checked.
    </v-alert>
    <v-alert v-if="sender?.syncError" type="warning" variant="tonal" density="compact" class="mb-4">
      {{ sender.syncError }}
    </v-alert>

    <SettingsCard title="Lab number" icon="mdi-message-text-outline" class="mb-4">
      <v-text-field v-model="form.phoneNumber" label="Phone number" variant="outlined" density="compact" hide-details class="mb-3" />
      <v-text-field v-model="form.messagingServiceSid" label="Messaging Service ID" hint="Leave empty to send from the number directly." persistent-hint variant="outlined" density="compact" hide-details="auto" class="mb-3" />
      <v-text-field v-model="form.displayName" label="How texts name the lab" hint="Include the university name." persistent-hint variant="outlined" density="compact" hide-details="auto" class="mb-3" />
      <v-text-field v-model="form.visitLocation" label="Visit location" hint="A short place, such as a room name." persistent-hint variant="outlined" density="compact" hide-details="auto" class="mb-3" />
      <v-switch v-model="form.enabled" color="primary" hide-details density="compact" label="Turn texting on for this lab" />
      <v-alert v-if="senderError" type="error" variant="tonal" density="compact" class="mt-3">{{ senderError }}</v-alert>
      <v-alert v-if="senderSaved" type="success" variant="tonal" density="compact" class="mt-3">Lab number saved.</v-alert>
      <div class="mt-3">
        <v-btn color="primary" prepend-icon="mdi-content-save" :loading="savingSender" @click="saveSender">Save lab number</v-btn>
      </div>
    </SettingsCard>

    <SettingsCard title="Wording" icon="mdi-message-text-outline" class="mb-4">
      <p class="text-body-2 text-medium-emphasis mb-4">Use {lab} in every text. Segment counts come from the server after saving.</p>
      <v-alert v-if="templateError" type="error" variant="tonal" density="compact" class="mb-3">{{ templateError }}</v-alert>
      <div v-for="item in templates" :key="item.type" class="mb-5">
        <div class="d-flex align-center flex-wrap ga-2 mb-2">
          <span class="text-subtitle-2 font-weight-bold">{{ typeLabel(item.type) }}</span>
          <v-chip v-if="item.isDefault" size="x-small" variant="tonal">Default</v-chip>
          <span class="text-caption text-medium-emphasis">Version {{ item.version }} &middot; {{ item.segments }} {{ item.segments === 1 ? 'segment' : 'segments' }}</span>
          <v-chip v-if="item.level === 'warn'" size="x-small" color="warning" variant="tonal">Long</v-chip>
        </div>
        <v-textarea v-model="item.draft" variant="outlined" density="compact" no-resize rows="3" hide-details />
        <div class="d-flex align-center ga-2 mt-2">
          <v-btn color="primary" size="small" prepend-icon="mdi-content-save" :loading="savingTemplateType === item.type" :disabled="item.draft === item.body" @click="saveTemplate(item)">Save</v-btn>
          <v-btn variant="text" size="small" :disabled="item.isDefault || savingTemplateType === item.type" @click="resetTemplate(item)">Reset to default</v-btn>
        </div>
      </div>
    </SettingsCard>

    <SettingsCard v-if="canTest" title="Test text" icon="mdi-message-text-outline" class="mb-4">
      <p class="text-body-2 text-medium-emphasis mb-3">Test texts go only to approved test numbers.</p>
      <p v-if="testNumbers.length" class="text-body-2 mb-3">Approved test numbers: {{ testNumbers.join(", ") }}</p>
      <v-row dense>
        <v-col cols="12" md="6">
          <v-text-field v-model="test.to" label="Test number" variant="outlined" density="compact" hide-details />
        </v-col>
        <v-col cols="12" md="6">
          <v-select v-model="test.type" :items="templates.map((item) => ({ title: typeLabel(item.type), value: item.type }))" label="Kind of text" variant="outlined" density="compact" hide-details />
        </v-col>
      </v-row>
      <v-alert v-if="testError" type="error" variant="tonal" density="compact" class="mt-3">{{ testError }}</v-alert>
      <v-alert v-if="testResult" type="success" variant="tonal" density="compact" class="mt-3" role="status">{{ testResult }}</v-alert>
      <div class="mt-3">
        <v-btn color="primary" prepend-icon="mdi-send" :loading="testing" :disabled="!test.to.trim()" @click="sendTest">Send test text</v-btn>
      </div>
    </SettingsCard>

    <SettingsCard title="Recent failures" icon="mdi-message-alert-outline">
      <p v-if="!failures.length" class="text-body-2 text-medium-emphasis">No recent failures.</p>
      <v-list v-else density="compact">
        <v-list-item v-for="failure in failures" :key="failure.id">
          <v-list-item-title>{{ typeLabel(failure.type) }} &middot; {{ failure.state }} &middot; {{ failure.to }}</v-list-item-title>
          <v-list-item-subtitle>{{ failure.errorCode || "No error code" }} &middot; {{ formatTime(failure.at) }}</v-list-item-subtitle>
        </v-list-item>
      </v-list>
    </SettingsCard>
  </template>
</template>

<script>
import sms, { newRequestId } from "@/services/sms";
import SettingsCard from "@/components/settings/SettingsCard.vue";

const TYPE_LABELS = {
  Confirmation: "Confirmation",
  ScheduleUpdate: "Schedule update",
  Reminder: "Reminder",
  Reschedule: "Reschedule",
  cancelledReminder: "Cancelled reminder",
  noShowReminder: "No-show reminder",
};

export default {
  name: "LabTextMessages",
  components: { SettingsCard },
  props: { canTest: Boolean },
  data: () => ({
    loading: false,
    loaded: false,
    error: "",
    systemEnabled: null,
    providerReady: false,
    webhookReady: false,
    testNumbers: [],
    sender: null,
    form: { phoneNumber: "", messagingServiceSid: "", displayName: "", visitLocation: "", enabled: false },
    savingSender: false,
    senderError: "",
    senderSaved: false,
    templates: [],
    savingTemplateType: null,
    templateError: "",
    test: { to: "", type: "Confirmation" },
    testing: false,
    // Kept until the server answers, so a retry after a network error is not a second text.
    testRequest: null,
    testError: "",
    testResult: "",
    failures: [],
  }),
  computed: {
    syncStale() {
      if (!this.sender?.enabled || !this.sender.lastSyncAt || this.sender.syncError) return Boolean(this.sender?.enabled);
      return Date.now() - new Date(this.sender.lastSyncAt).getTime() > 20 * 60 * 1000;
    },
  },
  mounted() {
    this.load();
  },
  methods: {
    typeLabel(type) {
      return TYPE_LABELS[type] || type;
    },
    formatTime(value) {
      return value ? new Date(value).toLocaleString() : "";
    },
    async load() {
      this.loading = true;
      this.error = "";
      try {
        const { data } = await sms.getSettings();
        this.systemEnabled = data.systemEnabled;
        this.providerReady = data.providerReady;
        this.webhookReady = data.webhookReady;
        this.testNumbers = data.testNumbers || [];
        this.sender = data.sender;
        this.form = data.sender
          ? {
              phoneNumber: data.sender.phoneNumber || "",
              messagingServiceSid: data.sender.messagingServiceSid || "",
              displayName: data.sender.displayName || "",
              visitLocation: data.sender.visitLocation || "",
              enabled: data.sender.enabled,
            }
          : { phoneNumber: "", messagingServiceSid: "", displayName: "", visitLocation: "", enabled: false };
        this.templates = (data.templates || []).map((item) => ({ ...item, draft: item.body }));
        this.failures = data.failures || [];
        this.loaded = true;
      } catch (error) {
        this.error = error.response?.data?.message || "Unable to load text message settings.";
      } finally {
        this.loading = false;
      }
    },
    async saveSender() {
      this.savingSender = true;
      this.senderError = "";
      this.senderSaved = false;
      try {
        const { data } = await sms.saveSender({ ...this.form });
        this.sender = data;
        this.form = {
          phoneNumber: data.phoneNumber || "",
          messagingServiceSid: data.messagingServiceSid || "",
          displayName: data.displayName || "",
          visitLocation: data.visitLocation || "",
          enabled: data.enabled,
        };
        this.senderSaved = true;
      } catch (error) {
        this.senderError = error.response?.data?.message || "Unable to save the lab number.";
      } finally {
        this.savingSender = false;
      }
    },
    async saveTemplate(item) {
      this.savingTemplateType = item.type;
      this.templateError = "";
      try {
        const { data } = await sms.saveTemplate(item.type, { body: item.draft, version: item.version });
        Object.assign(item, data, { draft: data.body });
      } catch (error) {
        this.templateError = error.response?.data?.message || "Unable to save the wording.";
      } finally {
        this.savingTemplateType = null;
      }
    },
    async resetTemplate(item) {
      this.savingTemplateType = item.type;
      this.templateError = "";
      try {
        const { data } = await sms.deleteTemplate(item.type);
        Object.assign(item, data, { draft: data.body });
      } catch (error) {
        this.templateError = error.response?.data?.message || "Unable to reset the wording.";
      } finally {
        this.savingTemplateType = null;
      }
    },
    async sendTest() {
      this.testing = true;
      this.testError = "";
      this.testResult = "";
      try {
        const { data } = await sms.sendTest({ to: this.test.to.trim(), type: this.test.type, requestId: this.testRequest ||= newRequestId() });
        this.testRequest = null;
        if (["accepted", "sent", "delivered"].includes(data.state)) this.testResult = "Test text sent.";
        else if (data.state === "uncertain") this.testError = "Twilio did not confirm this text. Check the phone before trying again.";
        else this.testError = `The test text was not sent${data.errorCode ? ` (error ${data.errorCode})` : ""}.`;
      } catch (error) {
        if (error.response) this.testRequest = null;
        this.testError = error.response?.data?.message || "Unable to send the test text.";
      } finally {
        this.testing = false;
      }
    },
  },
};
</script>
