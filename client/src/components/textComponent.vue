<template>
  <div class="text-compose">
    <v-alert v-if="previewError" type="error" variant="tonal" density="compact" class="mb-3">
      {{ previewError }}
    </v-alert>
    <v-alert v-if="resultMessage" :type="resultType" variant="tonal" density="compact" class="mb-3" role="status">
      {{ resultMessage }}
    </v-alert>

    <v-textarea
      v-model="text"
      label="Text"
      rows="4"
      no-resize
      variant="outlined"
      density="compact"
      hide-details
      class="mb-2"
    />

    <div class="text-caption text-medium-emphasis mb-2">
      <span v-if="preview?.to">To {{ preview.to }}</span>
      <span v-if="preview"> &middot; {{ preview.segments }} segments</span>
      <span v-if="preview?.level === 'warn'"> &middot; Long</span>
      <span v-if="preview?.level === 'refuse'"> &middot; Too long</span>
      <span v-if="previewLoading"> &middot; Checking&hellip;</span>
    </div>

    <v-alert v-if="preview && !preview.eligible && preview.reasons.length" type="warning" variant="tonal" density="compact" class="mb-3">
      <span v-for="reason in preview.reasons" :key="reason.code" class="d-block">{{ reason.message || reason.code }}</span>
    </v-alert>
    <v-alert v-if="preview?.warnings.length" type="warning" variant="tonal" density="compact" class="mb-3">
      <span v-for="warning in preview.warnings" :key="warning" class="d-block">{{ warning }}</span>
    </v-alert>

    <div v-if="preview?.body" class="phone-bubble">
      <div class="phone-label">Preview</div>
      <p class="mb-0">{{ preview.body }}</p>
    </div>
    <v-progress-linear v-if="previewLoading" indeterminate color="primary" class="mt-2" />
  </div>
</template>

<script>
import sms, { newRequestId } from "@/services/sms";

export default {
  name: "textComponent",
  props: {
    emailType: String,
    scheduleId: { type: [Number, String], default: null },
    appointments: { type: Array, default: () => [] },
    dialog: Boolean,
  },
  emits: ["ready"],
  data: () => ({
    text: "",
    preview: null,
    previewForBody: null,
    // The server's own wording, to tell an edited text from an untouched one.
    initialBody: null,
    previewSignature: null,
    previewLoading: false,
    previewError: "",
    sending: false,
    sent: false,
    uncertain: false,
    failedCode: null,
    requestId: null,
    requestIdKey: null,
    previewSeq: 0,
    previewTimer: null,
    activated: false,
  }),
  computed: {
    signature() {
      return `${this.scheduleId}|${this.emailType}|${this.appointments.map((appointment) => appointment.id).join(",")}`;
    },
    canSend() {
      return !this.sending && !this.uncertain && !this.sent && !!this.preview && this.preview.eligible &&
        !!this.preview.token && this.preview.level !== "refuse" &&
        this.previewForBody === this.text && this.previewSignature === this.signature && this.text.trim() !== "";
    },
    resultMessage() {
      if (this.sent) return "Text sent.";
      if (this.uncertain) return "It is not yet known whether the text was sent. Do not send it again.";
      if (this.failedCode) return `Text failed (${this.failedCode}).`;
      return "";
    },
    resultType() {
      if (this.sent) return "success";
      if (this.uncertain) return "warning";
      return "error";
    },
  },
  watch: {
    text(newVal, oldVal) {
      if (!this.activated || !this.dialog || newVal === oldVal || this.uncertain || this.sent) return;
      // The first preview fills the box; that is not an edit.
      if (this.previewForBody === newVal && this.previewSignature === this.signature) return;
      this.failedCode = null;
      this.schedulePreview();
    },
    // A different schedule, kind of message or selection is a different text.
    signature() { if (this.activated && this.dialog) this.loadInitial(); },
    canSend() { this.notifyReady(); },
    dialog(val) {
      if (!val) {
        this.activated = false;
        this.resetState();
      }
    },
  },
  beforeUnmount() {
    clearTimeout(this.previewTimer);
    this.previewSeq += 1;
  },
  methods: {
    appointmentIds() {
      return this.appointments.map((appointment) => appointment.id);
    },
    notifyReady() {
      this.$emit("ready", { scheduleId: this.scheduleId, canSend: this.canSend, sending: this.sending, uncertain: this.uncertain, sent: this.sent });
    },
    resetState() {
      clearTimeout(this.previewTimer);
      this.previewSeq += 1;
      this.text = "";
      this.preview = null;
      this.previewForBody = null;
      this.previewSignature = null;
      this.previewLoading = false;
      this.previewError = "";
      this.sending = false;
      this.sent = false;
      this.uncertain = false;
      this.failedCode = null;
      this.requestId = null;
      this.requestIdKey = null;
    },
    refresh() {
      this.activated = true;
      // Coming back from Email keeps the draft and its send result.
      if (this.preview && this.previewSignature === this.signature) this.notifyReady();
      else if (this.dialog) this.loadInitial();
    },
    async loadInitial() {
      if (!this.scheduleId || !this.emailType || !this.appointments.length) return;
      const seq = ++this.previewSeq;
      const sig = this.signature;
      clearTimeout(this.previewTimer);
      this.previewLoading = true;
      this.previewError = "";
      this.sent = false;
      this.uncertain = false;
      this.failedCode = null;
      try {
        const { data } = await sms.previewText({ scheduleId: this.scheduleId, appointmentIds: this.appointmentIds(), type: this.emailType });
        if (seq !== this.previewSeq || sig !== this.signature) return;
        this.preview = data;
        this.previewSignature = sig;
        if (data.body != null) {
          this.text = data.body;
          this.initialBody = data.body;
          this.previewForBody = data.body;
        } else {
          this.text = "";
          this.previewForBody = null;
        }
      } catch (error) {
        if (seq !== this.previewSeq || sig !== this.signature) return;
        this.preview = null;
        this.previewForBody = null;
        // For example, the reminder wording says "tomorrow" but the visit is later. Staff can write their own.
        this.previewError = error.response?.data?.message || "Text is not available.";
      } finally {
        if (seq === this.previewSeq) {
          this.previewLoading = false;
          this.notifyReady();
        }
      }
    },
    schedulePreview() {
      clearTimeout(this.previewTimer);
      this.previewTimer = setTimeout(() => this.loadEditedPreview(), 500);
    },
    async loadEditedPreview() {
      const body = this.text;
      if (!body.trim() || !this.scheduleId || !this.emailType || !this.appointments.length) {
        this.previewForBody = null;
        this.notifyReady();
        return;
      }
      const seq = ++this.previewSeq;
      const sig = this.signature;
      this.previewLoading = true;
      try {
        const { data } = await sms.previewText({ scheduleId: this.scheduleId, appointmentIds: this.appointmentIds(), type: this.emailType, body });
        if (seq !== this.previewSeq || sig !== this.signature) return;
        this.preview = data;
        this.previewSignature = sig;
        this.previewForBody = body;
        this.previewError = "";
      } catch (error) {
        if (seq !== this.previewSeq || sig !== this.signature) return;
        this.previewError = error.response?.data?.message || "Text could not be checked.";
      } finally {
        if (seq === this.previewSeq) {
          this.previewLoading = false;
          this.notifyReady();
        }
      }
    },
    async sendText() {
      if (this.sending || !this.canSend) return null;
      const key = `${this.signature}|${this.text}`;
      if (key !== this.requestIdKey) {
        this.requestId = newRequestId();
        this.requestIdKey = key;
      }
      this.sending = true;
      this.previewError = "";
      this.failedCode = null;
      try {
        const { data } = await sms.sendText({
          scheduleId: this.scheduleId,
          appointmentIds: this.appointmentIds(),
          type: this.emailType,
          body: this.text,
          token: this.preview.token,
          requestId: this.requestId,
        });
        if (["accepted", "sent", "delivered"].includes(data.state)) this.sent = true;
        else if (data.state === "uncertain") this.uncertain = true;
        else if (["failed", "undelivered"].includes(data.state)) {
          this.failedCode = data.errorCode || "FAILED";
          // Certainly not sent, so another try is a new text.
          this.requestIdKey = null;
        }
        else this.uncertain = true;
        return data;
      } catch (error) {
        if (error.response?.data?.code === "PREVIEW_STALE") {
          // Untouched wording is written again, so it shows the current visit.
          await (this.text === this.initialBody ? this.loadInitial() : this.loadEditedPreview());
          this.previewError = "Something changed. Review the text again.";
          return null;
        }
        this.previewError = error.response?.data?.message || "Text could not be sent. Check before trying again.";
        return null;
      } finally {
        this.sending = false;
        this.notifyReady();
      }
    },
  },
};
</script>

<style scoped>
.phone-bubble {
  max-width: 420px;
  padding: 10px 14px;
  border-radius: 16px;
  background: #f1f5f9;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.phone-label {
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(0, 0, 0, 0.45);
  margin-bottom: 4px;
}
</style>
