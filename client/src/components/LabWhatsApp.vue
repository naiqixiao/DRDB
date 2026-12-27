<template>
  <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">
    {{ error }}
    <template #append><v-btn variant="text" size="small" @click="load">Retry</v-btn></template>
  </v-alert>
  <v-progress-linear v-if="loading" indeterminate color="primary" class="mb-4" />
  <v-btn v-if="!loaded && !loading" variant="tonal" @click="load">Retry</v-btn>

  <template v-if="loaded">
    <v-alert v-if="systemEnabled === false" type="warning" variant="tonal" density="compact" class="mb-4">
      WhatsApp is off for the whole system, so no WhatsApp messages will be sent.
    </v-alert>
    <v-alert v-if="!providerReady" type="warning" variant="tonal" density="compact" class="mb-4">
      Meta is not set up yet. The access token, app secret and verify token are server environment settings, so they are not entered here.
    </v-alert>
    <v-alert v-if="!webhookReady" type="warning" variant="tonal" density="compact" class="mb-4">
      The webhook is not set up yet.
    </v-alert>
    <v-alert v-if="sender && !sender.lastWebhookAt" type="warning" variant="tonal" density="compact" class="mb-4">
      No webhook has been received from Meta yet. Check the webhook under WhatsApp &gt; Configuration in the Meta app at developers.facebook.com.
    </v-alert>
    <v-alert v-if="copyError" type="error" variant="tonal" density="compact" class="mb-4">{{ copyError }}</v-alert>

    <SettingsCard title="Lab number" icon="mdi-whatsapp" class="mb-4">
      <p class="text-body-2 text-medium-emphasis mb-4">
        WhatsApp goes directly to Meta. The access token, app secret and verify token are server environment settings, so they are not entered here.
      </p>
      <v-text-field v-model="form.phoneNumberId" label="Phone number ID" variant="outlined" density="compact" hide-details class="mb-3" />
      <v-text-field v-model="form.wabaId" label="WhatsApp Business Account ID" variant="outlined" density="compact" hide-details class="mb-3" />
      <v-text-field v-model="form.displayName" label="How messages name the lab" hint="Include the university name." persistent-hint variant="outlined" density="compact" hide-details="auto" class="mb-3" />
      <v-text-field v-model="form.visitLocation" label="Visit location" hint="A short place, such as a room name." persistent-hint variant="outlined" density="compact" hide-details="auto" class="mb-3" />
      <v-switch v-model="form.enabled" color="primary" hide-details density="compact" label="Turn WhatsApp on for this lab" />
      <template v-if="sender">
        <div class="text-caption font-weight-bold text-uppercase text-muted mt-4 mb-2 px-1">From Meta</div>
        <v-text-field :model-value="sender.phoneNumber || ''" label="Phone number" disabled variant="outlined" density="compact" hide-details class="mb-3" />
        <v-text-field :model-value="sender.verifiedName || ''" label="Verified name" disabled variant="outlined" density="compact" hide-details class="mb-3" />
      </template>
      <v-alert v-if="senderError" type="error" variant="tonal" density="compact" class="mt-3">{{ senderError }}</v-alert>
      <v-alert v-if="senderSaved" type="success" variant="tonal" density="compact" class="mt-3">Lab number saved.</v-alert>
      <div class="mt-3">
        <v-btn color="primary" prepend-icon="mdi-content-save" :loading="savingSender" :disabled="savingSender || !form.phoneNumberId.trim() || !form.wabaId.trim()" @click="saveSender">Save lab number</v-btn>
      </div>
    </SettingsCard>

    <SettingsCard title="Webhook" icon="mdi-webhook" class="mb-4">
      <p v-if="webhookUrl" class="text-body-2 text-medium-emphasis mb-3">Use this address for the webhook under WhatsApp &gt; Configuration in the Meta app at developers.facebook.com.</p>
      <div v-if="webhookUrl" class="d-flex align-center ga-2">
        <v-text-field :model-value="webhookUrl" readonly variant="outlined" density="compact" hide-details class="flex-grow-1" />
        <v-btn color="primary" variant="tonal" :icon="copiedKey === 'webhook' ? 'mdi-check' : 'mdi-content-copy'" :disabled="!webhookUrl" aria-label="Copy webhook URL" @click="copyText(webhookUrl, 'webhook')" />
      </div>
      <p v-else class="text-body-2 text-medium-emphasis mb-0">No webhook URL is set up yet.</p>
      <p class="text-body-2 mt-3 mb-0">
        {{ sender?.lastWebhookAt ? `Last webhook: ${formatTime(sender.lastWebhookAt)}` : "No webhook has been received yet." }}
      </p>
    </SettingsCard>

    <SettingsCard title="Templates" icon="mdi-whatsapp" class="mb-4">
      <template #actions>
        <v-btn icon="mdi-refresh" variant="text" size="small" :loading="templatesLoading" :disabled="!sender || templatesLoading" aria-label="Refresh templates" @click="loadTemplates" />
      </template>
      <p v-pre class="text-body-2 text-medium-emphasis mb-3">Templates are created and approved in Meta's WhatsApp Manager. Use the named variables {{lab}}, {{when}} and {{where}}.</p>
      <p v-if="!sender" class="text-body-2 text-medium-emphasis mb-3">Save the lab number first, then approved templates will appear here.</p>
      <v-alert v-if="templateListError" type="error" variant="tonal" density="compact" class="mb-3">
        {{ templateListError }}
        <template #append><v-btn variant="text" size="small" :disabled="templatesLoading" @click="loadTemplates">Retry</v-btn></template>
      </v-alert>
      <v-alert v-if="templateError" type="error" variant="tonal" density="compact" class="mb-3">{{ templateError }}</v-alert>
      <div v-for="item in mappings" :key="item.type" class="mb-5">
        <div class="d-flex align-center flex-wrap ga-2 mb-2">
          <span class="text-subtitle-2 font-weight-bold">{{ typeLabel(item.type) }}</span>
          <v-chip v-if="item.mapped" size="x-small" variant="tonal">{{ item.mapped.status }}</v-chip>
        </div>
        <div v-if="item.mapped" class="mb-3">
          <p class="text-body-2 mb-1"><strong>{{ item.mapped.name }}</strong> &middot; {{ item.mapped.language }} &middot; {{ item.mapped.category }}</p>
          <p v-if="item.mapped.header" class="text-body-2 mb-1">{{ item.mapped.header }}</p>
          <p class="text-body-2 text-medium-emphasis mb-1">{{ item.mapped.body }}</p>
          <p v-if="item.mapped.footer" class="text-body-2 text-medium-emphasis mb-1">{{ item.mapped.footer }}</p>
          <p v-if="item.mapped.checkedAt" class="text-caption text-medium-emphasis mb-0">Checked {{ formatTime(item.mapped.checkedAt) }}</p>
        </div>
        <p v-else class="text-body-2 text-medium-emphasis mb-3">No template chosen yet.</p>
        <div v-if="item.suggestedBody" class="d-flex align-start ga-2 mb-3">
          <div class="flex-grow-1">
            <div class="text-caption font-weight-bold text-uppercase text-muted mb-1">Suggested wording</div>
            <p class="text-body-2 text-medium-emphasis mb-0">{{ item.suggestedBody }}</p>
          </div>
          <v-btn icon="mdi-content-copy" variant="text" size="small" :aria-label="`Copy suggested wording for ${typeLabel(item.type)}`" @click="copyText(item.suggestedBody, `suggested-${item.type}`)" />
        </div>
        <v-select
          v-model="selectedTemplate[item.type]"
          :items="templateOptions"
          :loading="templatesLoading"
          :disabled="!sender || templatesLoading"
          label="Approved template"
          variant="outlined"
          density="compact"
          hide-details
          class="mb-2"
        />
        <div class="d-flex align-center ga-2">
          <v-btn color="primary" size="small" prepend-icon="mdi-content-save" :loading="savingTemplateType === item.type" :disabled="!sender || templatesLoading || !selectedTemplate[item.type] || savingTemplateType === item.type || clearingTemplateType === item.type" @click="saveTemplate(item)">Save</v-btn>
          <v-btn variant="text" size="small" :loading="clearingTemplateType === item.type" :disabled="!item.mapped || savingTemplateType === item.type || clearingTemplateType === item.type" @click="clearTemplate(item)">Clear</v-btn>
        </div>
      </div>
      <p v-if="sender && !templatesLoading && !templateListError && !catalogue.length" class="text-body-2 text-medium-emphasis mb-0">No templates found in Meta yet.</p>
    </SettingsCard>

    <SettingsCard v-if="canTest" title="Test message" icon="mdi-whatsapp" class="mb-4">
      <p class="text-body-2 text-medium-emphasis mb-3">Test messages go only to approved test numbers.</p>
      <p v-if="testNumbers.length" class="text-body-2 mb-3">Approved test numbers: {{ testNumbers.join(", ") }}</p>
      <v-row dense>
        <v-col cols="12" md="6">
          <v-text-field v-model="test.to" label="Test number" variant="outlined" density="compact" hide-details />
        </v-col>
        <v-col cols="12" md="6">
          <v-select v-model="test.type" :items="bookingTypes.map((type) => ({ title: typeLabel(type), value: type }))" label="Kind of message" variant="outlined" density="compact" hide-details />
        </v-col>
      </v-row>
      <v-alert v-if="testError" type="error" variant="tonal" density="compact" class="mt-3">{{ testError }}</v-alert>
      <v-alert v-if="testResult" type="success" variant="tonal" density="compact" class="mt-3" role="status">{{ testResult }}</v-alert>
      <div class="mt-3">
        <v-btn color="primary" prepend-icon="mdi-send" :loading="testing" :disabled="testing || !test.to.trim()" @click="sendTest">Send test message</v-btn>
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

const BOOKING_TYPES = ["Confirmation", "ScheduleUpdate", "Reminder", "Reschedule", "cancelledReminder", "noShowReminder"];
const TYPE_LABELS = {
  Confirmation: "Confirmation",
  ScheduleUpdate: "Schedule update",
  Reminder: "Reminder",
  Reschedule: "Reschedule",
  cancelledReminder: "Cancelled reminder",
  noShowReminder: "No-show reminder",
};

export default {
  name: "LabWhatsApp",
  components: { SettingsCard },
  props: { canTest: Boolean },
  data: () => ({
    loading: false,
    loaded: false,
    error: "",
    systemEnabled: null,
    providerReady: false,
    webhookReady: false,
    webhookUrl: null,
    testNumbers: [],
    sender: null,
    form: { phoneNumberId: "", wabaId: "", displayName: "", visitLocation: "", enabled: false },
    savingSender: false,
    senderError: "",
    senderSaved: false,
    mappings: [],
    catalogue: [],
    templatesLoading: false,
    templateListError: "",
    templateError: "",
    selectedTemplate: Object.fromEntries(BOOKING_TYPES.map((type) => [type, ""])),
    savingTemplateType: null,
    clearingTemplateType: null,
    bookingTypes: BOOKING_TYPES,
    test: { to: "", type: "Confirmation" },
    testing: false,
    // Kept until the server answers, so a retry after a network error is not a second message.
    testRequest: null,
    testError: "",
    testResult: "",
    failures: [],
    copiedKey: "",
    copyError: "",
    copyTimer: null,
    loadSeq: 0,
    catalogueSeq: 0,
  }),
  computed: {
    templateOptions() {
      return this.catalogue.map((item) => ({
        title: item.usable ? `${item.name} (${item.language})` : `${item.name} (${item.language}) — ${item.problem || item.status || "Not usable"}`,
        value: item.id,
        // item-props defaults to the 'props' key, so this disables unusable options in VListItem.
        props: { disabled: !item.usable },
      }));
    },
  },
  mounted() {
    this.load();
  },
  beforeUnmount() {
    clearTimeout(this.copyTimer);
  },
  methods: {
    typeLabel(type) {
      return TYPE_LABELS[type] || type;
    },
    formatTime(value) {
      return value ? new Date(value).toLocaleString() : "";
    },
    async copyText(value, key) {
      if (!value) return;
      if (!navigator.clipboard?.writeText) {
        this.copyError = "Copy needs HTTPS or localhost. Select the text and copy it by hand.";
        return;
      }
      try {
        await navigator.clipboard.writeText(value);
        this.copiedKey = key;
        this.copyError = "";
        clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => {
          if (this.copiedKey === key) this.copiedKey = "";
        }, 2000);
      } catch {
        this.copyError = "Copy did not work. Select the text and copy it by hand.";
      }
    },
    async load() {
      const seq = ++this.loadSeq;
      this.loading = true;
      this.error = "";
      try {
        const { data } = await sms.getWhatsAppSettings();
        if (seq !== this.loadSeq) return;
        this.systemEnabled = data.systemEnabled;
        this.providerReady = data.providerReady;
        this.webhookReady = data.webhookReady;
        this.webhookUrl = data.webhookUrl ?? null;
        this.testNumbers = data.testNumbers || [];
        this.sender = data.sender;
        this.form = data.sender
          ? {
              phoneNumberId: data.sender.phoneNumberId || "",
              wabaId: data.sender.wabaId || "",
              displayName: data.sender.displayName || "",
              visitLocation: data.sender.visitLocation || "",
              enabled: data.sender.enabled,
            }
          : { phoneNumberId: "", wabaId: "", displayName: "", visitLocation: "", enabled: false };
        this.mappings = data.templates || [];
        this.failures = data.failures || [];
        this.loaded = true;
        if (data.sender) this.loadTemplates();
      } catch (error) {
        if (seq !== this.loadSeq) return;
        this.error = error.response?.data?.message || "Unable to load WhatsApp settings.";
      } finally {
        if (seq === this.loadSeq) this.loading = false;
      }
    },
    resetTemplateSelections() {
      // Invalidate any in-flight catalogue fetch for the previous account, so a late
      // answer cannot fill in selections for the new one.
      this.catalogueSeq += 1;
      this.catalogue = [];
      this.selectedTemplate = Object.fromEntries(BOOKING_TYPES.map((type) => [type, ""]));
      this.templatesLoading = false;
      this.templateListError = "";
    },
    async saveSender() {
      this.savingSender = true;
      this.senderError = "";
      this.senderSaved = false;
      const previousWabaId = this.sender?.wabaId || null;
      try {
        const { data } = await sms.saveWhatsAppSender({ ...this.form });
        this.sender = data;
        this.form = {
          phoneNumberId: data.phoneNumberId || "",
          wabaId: data.wabaId || "",
          displayName: data.displayName || "",
          visitLocation: data.visitLocation || "",
          enabled: data.enabled,
        };
        this.senderSaved = true;
        if (previousWabaId && data.wabaId && previousWabaId !== data.wabaId) {
          // The server deletes the lab's template choices for a new WhatsApp Business
          // Account, so drop the old selections and reload the server's current mappings.
          // load() does not clear senderSaved, so the saved message stays up.
          this.resetTemplateSelections();
          await this.load();
        } else {
          this.loadTemplates();
        }
      } catch (error) {
        this.senderError = error.response?.data?.message || "Unable to save the lab number.";
      } finally {
        this.savingSender = false;
      }
    },
    async loadTemplates() {
      const seq = ++this.catalogueSeq;
      this.templatesLoading = true;
      this.templateListError = "";
      try {
        const { data } = await sms.getWhatsAppTemplates();
        if (seq !== this.catalogueSeq) return;
        this.catalogue = data.templates || [];
        // Pre-select a still-usable template that matches what is already chosen.
        for (const mapping of this.mappings) {
          if (!mapping.mapped || this.selectedTemplate[mapping.type]) continue;
          const match = this.catalogue.find((item) => item.usable && item.name === mapping.mapped.name && item.language === mapping.mapped.language);
          if (match) this.selectedTemplate[mapping.type] = match.id;
        }
      } catch (error) {
        if (seq !== this.catalogueSeq) return;
        this.templateListError = error.response?.data?.message || "Unable to load templates from Meta.";
      } finally {
        if (seq === this.catalogueSeq) this.templatesLoading = false;
      }
    },
    replaceMapping(data) {
      const index = this.mappings.findIndex((item) => item.type === data.type);
      if (index >= 0) this.mappings.splice(index, 1, data);
      else this.mappings.push(data);
    },
    async saveTemplate(item) {
      this.savingTemplateType = item.type;
      this.templateError = "";
      try {
        const { data } = await sms.saveWhatsAppTemplate(item.type, { templateId: this.selectedTemplate[item.type] });
        this.replaceMapping(data);
      } catch (error) {
        this.templateError = error.response?.data?.message || "Unable to save the template.";
      } finally {
        this.savingTemplateType = null;
      }
    },
    async clearTemplate(item) {
      this.clearingTemplateType = item.type;
      this.templateError = "";
      try {
        const { data } = await sms.deleteWhatsAppTemplate(item.type);
        this.replaceMapping(data);
        this.selectedTemplate[item.type] = "";
      } catch (error) {
        this.templateError = error.response?.data?.message || "Unable to clear the template.";
      } finally {
        this.clearingTemplateType = null;
      }
    },
    async sendTest() {
      this.testing = true;
      this.testError = "";
      this.testResult = "";
      try {
        const { data } = await sms.sendWhatsAppTest({ to: this.test.to.trim(), type: this.test.type, requestId: this.testRequest ||= newRequestId() });
        this.testRequest = null;
        if (["accepted", "sent", "delivered"].includes(data.state)) this.testResult = "Test message sent.";
        else if (data.state === "uncertain") this.testError = "Meta did not confirm this message. Check the phone before trying again.";
        else this.testError = `The test message was not sent${data.errorCode ? ` (error ${data.errorCode})` : ""}.`;
      } catch (error) {
        if (error.response) this.testRequest = null;
        this.testError = error.response?.data?.message || "Unable to send the test message.";
      } finally {
        this.testing = false;
      }
    },
  },
};
</script>
