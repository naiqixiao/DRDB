<template>
  <div>
    <v-divider class="my-4"></v-divider>
    <div class="d-flex justify-space-between align-center mb-1 px-1">
      <span class="text-caption font-weight-bold text-uppercase text-muted">Texting</span>
      <span v-if="loading" role="status" class="text-caption">Loading…</span>
    </div>

    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">
      {{ error }}
    </v-alert>

    <template v-if="status">
      <v-alert
        v-if="status.block"
        type="error"
        variant="tonal"
        density="compact"
        class="mb-3"
        icon="mdi-block-helper"
      >
        Number blocked
        <span v-if="status.block.blockedAt"> · {{ formatDate(status.block.blockedAt) }}</span>
      </v-alert>

      <v-select
        :model-value="status.settings.PreferredChannel"
        :items="channelItems"
        label="Preferred contact"
        density="compact"
        hide-details
        :disabled="saving"
        @update:model-value="changeChannel"
      />
      <p class="text-caption text-medium-emphasis mt-1 mb-3">
        <span v-if="status.settings.PreferredChannel === 'default'">Lab default: {{ channelItems.find(item => item.value === status.defaultContactMethod)?.title || "Email" }}. </span>
        Choosing a method does not grant permission to message.
      </p>

      <v-select
        :model-value="status.settings.SmsPhoneSource"
        :items="phoneItems"
        label="Text number"
        density="compact"
        hide-details
        :disabled="saving"
        @update:model-value="changePhoneSource"
      />
      <p v-if="status.number?.masked" class="text-caption text-medium-emphasis mt-1 mb-3">
        {{ status.number.masked }}
      </p>

      <v-switch
        :key="switchKey"
        :model-value="status.settings.SmsDisabled"
        label="Do not text"
        density="compact"
        hide-details
        :disabled="saving"
        @update:model-value="changeSmsDisabled"
      />
      <p class="text-caption text-medium-emphasis mt-1 mb-0">
        “Do not text” covers both text messages and WhatsApp.
      </p>

      <v-divider class="my-3"></v-divider>
      <span class="text-caption font-weight-bold text-uppercase text-muted">Availability</span>
      <p v-for="reason in sharedReasons" :key="reason.code" class="text-body-2 mt-1 mb-0">{{ reason.message }}</p>
      <v-list density="compact" class="text-left px-0">
        <v-list-item v-for="(purpose, key) in status.purposes" :key="key" class="px-0 align-start">
          <v-list-item-title class="d-flex align-center flex-wrap" style="gap: 6px">
            <span>{{ purposeLabel(key) }}</span>
            <v-chip size="x-small" :color="purpose.eligible ? 'success' : 'error'" variant="flat">
              {{ purpose.eligible ? "Available" : "Not available" }}
            </v-chip>
          </v-list-item-title>
          <v-list-item-subtitle v-if="ownReasons(purpose).length" class="text-wrap" style="-webkit-line-clamp: unset">
            <span v-for="reason in ownReasons(purpose)" :key="reason.code" class="d-block">
              {{ reason.message || reason.code }}
            </span>
          </v-list-item-subtitle>
        </v-list-item>
      </v-list>

      <template v-if="status.whatsapp">
        <v-divider class="my-3"></v-divider>
        <span class="text-caption font-weight-bold text-uppercase text-muted">WhatsApp availability</span>
        <p v-for="reason in whatsappSharedReasons" :key="reason.code" class="text-body-2 mt-1 mb-0">{{ reason.message }}</p>
        <v-list density="compact" class="text-left px-0">
          <v-list-item v-for="(purpose, key) in status.whatsapp.purposes" :key="key" class="px-0 align-start">
            <v-list-item-title class="d-flex align-center flex-wrap" style="gap: 6px">
              <span>{{ purposeLabel(key) }}</span>
              <v-chip size="x-small" :color="purpose.eligible ? 'success' : 'error'" variant="flat">
                {{ purpose.eligible ? "Available" : "Not available" }}
              </v-chip>
            </v-list-item-title>
            <v-list-item-subtitle v-if="ownWhatsAppReasons(purpose).length" class="text-wrap" style="-webkit-line-clamp: unset">
              <span v-for="reason in ownWhatsAppReasons(purpose)" :key="reason.code" class="d-block">
                {{ reason.message || reason.code }}
              </span>
            </v-list-item-subtitle>
          </v-list-item>
        </v-list>
      </template>

      <v-divider class="my-3"></v-divider>
      <p v-if="!status.history?.length" class="text-caption text-muted">No changes yet.</p>
      <v-btn
        v-else
        variant="text"
        size="small"
        :append-icon="showHistory ? 'mdi-chevron-up' : 'mdi-chevron-down'"
        :aria-expanded="showHistory"
        @click="showHistory = !showHistory"
      >
        Change history
      </v-btn>
      <v-list v-if="showHistory && status.history?.length" density="compact" class="text-left px-0">
        <v-list-item v-for="entry in status.history" :key="entry.id" class="px-0 align-start">
          <v-list-item-title class="text-caption">
            {{ formatDate(entry.at) }}
            <span v-if="entry.by"> · {{ entry.by }}</span>
          </v-list-item-title>
          <v-list-item-subtitle>
            <span class="d-block">{{ historyChange(entry) }}</span>
            <span v-if="entry.reason" class="d-block">{{ entry.reason }}</span>
          </v-list-item-subtitle>
        </v-list-item>
      </v-list>
    </template>

    <v-dialog v-model="reasonDialog" max-width="420px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title class="py-4">Reason</v-card-title>
        <v-card-text>
          <v-textarea
            v-model="reasonText"
            :label="reasonPrompt"
            rows="3"
            auto-grow
            hide-details="auto"
            autofocus
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer></v-spacer>
          <v-btn variant="text" @click="cancelReason">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!reasonText.trim() || saving" @click="confirmReason">
            Save
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script>
import sms from "@/services/sms";

export default {
  name: "FamilyTexting",
  props: {
    familyId: {
      type: [Number, String],
      default: null,
    },
  },
  data() {
    return {
      status: null,
      loading: false,
      saving: false,
      error: "",
      loadSeq: 0,
      reasonDialog: false,
      reasonText: "",
      reasonPrompt: "",
      pendingChange: null,
      // Redraws the switch when a change is not made; its checkbox keeps the click otherwise.
      switchKey: 0,
      showHistory: false,
    };
  },
  computed: {
    channelItems() {
      return [
        { title: "No preference", value: "default" },
        { title: "Email", value: "email" },
        { title: "Text", value: "text" },
        { title: "WhatsApp", value: "whatsapp" },
      ];
    },
    // Reasons that stop every kind of text are shown once, above the list.
    sharedReasons() {
      const purposes = Object.values(this.status?.purposes || {});
      return (purposes[0]?.reasons || []).filter(({ code }) =>
        purposes.every((purpose) => purpose.reasons.some((reason) => reason.code === code)));
    },
    whatsappSharedReasons() {
      const purposes = Object.values(this.status?.whatsapp?.purposes || {});
      return (purposes[0]?.reasons || []).filter(({ code }) =>
        purposes.every((purpose) => purpose.reasons.some((reason) => reason.code === code)));
    },
    phoneItems() {
      return [
        { title: "Cell phone", value: "CellPhone" },
        { title: "Phone", value: "Phone" },
      ];
    },
  },
  watch: {
    familyId: {
      immediate: true,
      handler() {
        this.load();
      },
    },
  },
  methods: {
    async load() {
      const seq = ++this.loadSeq;
      this.status = null;
      this.error = "";
      this.reasonDialog = false;
      this.reasonText = "";
      this.pendingChange = null;
      if (!this.familyId) {
        this.loading = false;
        return;
      }
      this.loading = true;
      try {
        const { data } = await sms.getFamily(this.familyId);
        if (seq !== this.loadSeq) return;
        this.status = data;
      } catch (error) {
        if (seq !== this.loadSeq) return;
        this.error = error.response?.data?.message || "Texting settings could not be loaded.";
      } finally {
        if (seq === this.loadSeq) this.loading = false;
      }
    },
    async saveChange(changes, reason) {
      if (!this.familyId || this.saving) return;
      const id = this.familyId;
      this.saving = true;
      this.error = "";
      try {
        const { data } = await sms.updateFamily(id, changes, reason);
        if (this.familyId === id) this.status = data;
      } catch (error) {
        // The controls show the last saved status, so a refused change
        // restores the saved value without touching this.status.
        if (this.familyId === id) {
          this.switchKey += 1;
          this.error = error.response?.data?.message || "The change was not saved.";
        }
      } finally {
        this.saving = false;
      }
    },
    changeChannel(value) {
      if (!this.status || value === this.status.settings.PreferredChannel) return;
      this.saveChange({ PreferredChannel: value });
    },
    changePhoneSource(value) {
      if (!this.status || value === this.status.settings.SmsPhoneSource) return;
      if (value === "Phone") {
        this.askReason({ SmsPhoneSource: "Phone" }, "Record how this number was confirmed as the family's mobile number.");
        return;
      }
      this.saveChange({ SmsPhoneSource: value });
    },
    changeSmsDisabled(value) {
      if (!this.status || value === this.status.settings.SmsDisabled) return;
      if (value === false) {
        this.askReason({ SmsDisabled: false }, "Record how the family agreed to receive texts and WhatsApp messages again.");
        return;
      }
      this.saveChange({ SmsDisabled: value });
    },
    askReason(changes, prompt) {
      this.pendingChange = changes;
      this.reasonPrompt = prompt;
      this.reasonText = "";
      this.reasonDialog = true;
    },
    cancelReason() {
      this.switchKey += 1;
      this.reasonDialog = false;
      this.pendingChange = null;
      this.reasonText = "";
    },
    async confirmReason() {
      const changes = this.pendingChange;
      const reason = this.reasonText.trim();
      this.reasonDialog = false;
      this.pendingChange = null;
      this.reasonText = "";
      if (changes && reason) await this.saveChange(changes, reason);
    },
    ownReasons(purpose) {
      return purpose.reasons.filter(({ code }) => !this.sharedReasons.some((shared) => shared.code === code));
    },
    ownWhatsAppReasons(purpose) {
      return purpose.reasons.filter(({ code }) => !this.whatsappSharedReasons.some((shared) => shared.code === code));
    },
    purposeLabel(key) {
      const labels = {
        recruitment: "Recruitment",
        scheduling: "Scheduling",
        reminders: "Reminders",
        replies: "Replies",
        completion: "Completion",
      };
      return labels[key] || key;
    },
    fieldLabel(field) {
      const labels = {
        PreferredChannel: "Preferred contact",
        SmsPhoneSource: "Text number",
        SmsDisabled: "Do not text",
      };
      return labels[field] || field;
    },
    valueLabel(field, value) {
      if (field === "PreferredChannel") return this.channelItems.find(item => item.value === value)?.title || "No preference";
      if (field === "SmsPhoneSource") return value === "Phone" ? "Phone" : "Cell phone";
      if (field === "SmsDisabled") return value ? "On" : "Off";
      return String(value ?? "—");
    },
    historyChange(entry) {
      const fields = Object.keys(entry.next || {});
      if (!fields.length) return entry.source || "Change";
      return fields
        .map((field) => `${this.fieldLabel(field)}: ${this.valueLabel(field, entry.previous?.[field])} → ${this.valueLabel(field, entry.next[field])}`)
        .join("; ");
    },
    formatDate(value) {
      const date = value ? new Date(value) : null;
      return date && !Number.isNaN(+date) ? date.toLocaleDateString() : "—";
    },
  },
};
</script>
