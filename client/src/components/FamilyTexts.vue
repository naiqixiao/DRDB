<template>
  <v-card v-if="!store.trainingMode && setUp" class="ds-card mb-6" variant="flat">
    <v-toolbar color="transparent" density="compact" class="px-2">
      <v-icon class="mr-2" color="primary">mdi-message-text-outline</v-icon>
      <span class="text-subtitle-1 font-weight-bold" style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))">
        Family messages
      </span>
      <v-chip v-if="waiting" size="small" color="primary" class="ml-2">{{ waiting }} new</v-chip>
      <v-spacer />
      <v-btn icon="mdi-refresh" variant="text" size="small" aria-label="Refresh texts" :loading="loading" @click="refreshAll" />
    </v-toolbar>
    <v-divider />
    <v-card-text class="pt-3 pb-4">
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">
        {{ error }}
        <template #append><v-btn variant="text" size="small" @click="loadList">Retry</v-btn></template>
      </v-alert>
      <div class="d-flex align-center flex-wrap ga-2 mb-3">
        <v-btn-toggle v-model="view" mandatory density="compact" variant="outlined" color="primary" @update:model-value="changeView">
          <v-btn value="open" aria-label="Show open texts">Open</v-btn>
          <v-btn value="resolved" aria-label="Show resolved texts">Resolved</v-btn>
        </v-btn-toggle>
        <v-spacer />
        <v-btn icon="mdi-chevron-left" variant="text" size="small" aria-label="Previous page of texts" :disabled="page <= 1" @click="previousPage" />
        <span class="text-caption">Page {{ page }}</span>
        <v-btn icon="mdi-chevron-right" variant="text" size="small" aria-label="Next page of texts" :disabled="!hasNext" @click="nextPage" />
      </div>

      <p v-if="!loading && !conversations.length" class="text-body-2 text-medium-emphasis">No messages.</p>
      <v-list v-else density="compact">
        <v-list-item v-for="item in conversations" :key="item.id" :active="item.id === selectedId" @click="openConversation(item.id)">
          <v-list-item-title class="d-flex align-center flex-wrap ga-2">
            <span>{{ item.family?.name || "Unknown or shared number" }}</span>
            <span class="text-caption text-medium-emphasis">{{ item.phone || "Hidden number" }}</span>
            <v-chip size="x-small" variant="tonal" :color="item.channel === 'whatsapp' ? 'success' : 'primary'">{{ channelLabel(item.channel) }}</v-chip>
            <v-chip size="x-small" variant="tonal" :color="statusColor(item.status)">{{ statusLabel(item.status) }}</v-chip>
            <v-chip v-if="item.blocked" size="x-small" color="error" variant="tonal">Opted out</v-chip>
          </v-list-item-title>
          <v-list-item-subtitle>
            {{ item.assignee?.name ? "Assigned to " + item.assignee.name : "Unassigned" }}
            <span v-if="item.scheduleId"> &middot; Booking #{{ item.scheduleId }}</span>
            <span v-if="item.lastInboundAt"> &middot; {{ formatTime(item.lastInboundAt) }}</span>
          </v-list-item-subtitle>
        </v-list-item>
      </v-list>

      <template v-if="detail">
        <v-divider class="my-4" />
        <div class="d-flex align-center flex-wrap ga-2 mb-3">
          <v-btn variant="text" size="small" prepend-icon="mdi-arrow-left" @click="closeDetail">Back to list</v-btn>
          <span class="text-subtitle-2 font-weight-bold">{{ detail.conversation.family?.name || "Unknown or shared number" }}</span>
          <span class="text-caption text-medium-emphasis">{{ detail.conversation.phone || "Hidden number" }}</span>
          <v-chip size="small" variant="tonal" :color="detail.conversation.channel === 'whatsapp' ? 'success' : 'primary'">{{ channelLabel(detail.conversation.channel) }}</v-chip>
          <v-chip size="small" variant="tonal" :color="statusColor(detail.conversation.status)">{{ statusLabel(detail.conversation.status) }}</v-chip>
          <v-spacer />
          <v-btn v-if="detail.conversation.scheduleId" variant="tonal" color="primary" size="small" :loading="openingSchedule" @click="openAppointment">Open appointment</v-btn>
        </div>

        <v-alert v-if="detailError" type="error" variant="tonal" density="compact" class="mb-3">{{ detailError }}</v-alert>
        <v-alert v-if="detail.conversation.blocked" type="error" variant="tonal" density="compact" class="mb-3">
          This number opted out of {{ detail.conversation.channel === 'whatsapp' ? 'WhatsApp messages and texts' : 'texts' }}.
        </v-alert>

        <div v-for="message in detail.messages" :key="message.id" class="message-row mb-3">
          <div class="text-caption text-medium-emphasis mb-1">
            <span v-if="message.direction === 'in'">{{ detail.conversation.family?.name || "Parent" }} &middot; {{ formatTime(message.at) }}</span>
            <span v-else>{{ message.by || "Lab" }} &middot; {{ formatTime(message.at) }}</span>
            <v-chip size="x-small" variant="tonal" class="ml-2" :color="stateColor(message.state)">{{ message.state }}</v-chip>
            <span v-if="message.errorCode" class="ml-2">{{ message.errorCode }}</span>
          </div>
          <div class="message-body">{{ message.body }}</div>
          <div v-if="message.direction === 'out' && message.state === 'uncertain'" class="mt-2">
            <p class="text-caption mb-2">{{ detail.conversation.channel === 'whatsapp' ? 'Meta has no message log, so check with the family, then say whether this message was sent.' : 'Check the Twilio console first, then say whether this text was sent.' }}</p>
            <v-btn size="small" variant="tonal" color="primary" :loading="settling" @click="settle(message.id, true)">It was sent</v-btn>
            <v-btn size="small" variant="tonal" color="error" class="ml-2" :loading="settling" @click="settle(message.id, false)">It was not sent</v-btn>
          </div>
        </div>

        <template v-if="!detail.conversation.family && detail.conversation.phone">
          <v-divider class="my-4" />
          <p class="text-subtitle-2 font-weight-bold mb-2">Link to a family</p>
          <v-row dense>
            <v-col cols="12" md="4">
              <v-text-field v-model="linkFamilyId" label="Family ID" type="number" variant="outlined" density="compact" hide-details />
            </v-col>
            <v-col cols="12" md="4">
              <v-text-field v-model="linkScheduleId" label="Schedule ID (optional)" type="number" variant="outlined" density="compact" hide-details />
            </v-col>
            <v-col cols="12" md="4" class="d-flex align-center">
              <v-btn color="primary" :loading="changing" :disabled="!linkFamilyId" @click="linkFamily">Link</v-btn>
            </v-col>
          </v-row>
        </template>

        <v-divider class="my-4" />
        <div class="d-flex flex-wrap ga-3 align-center">
          <v-select
            :model-value="detail.conversation.assignee?.id || null"
            :items="members"
            item-title="Name"
            item-value="id"
            label="Assign to"
            clearable
            variant="outlined"
            density="compact"
            hide-details
            style="max-width: 240px"
            @update:model-value="assign"
          />
          <v-select
            v-model="resolveOutcome"
            :items="outcomes"
            item-title="title"
            item-value="value"
            label="Resolve as"
            clearable
            variant="outlined"
            density="compact"
            hide-details
            style="max-width: 240px"
          />
          <v-btn color="primary" :loading="changing" :disabled="!resolveOutcome || detail.conversation.status === 'resolved'" @click="resolve">Resolve</v-btn>
        </div>

        <template v-if="detail.conversation.family && !detail.conversation.blocked && detail.conversation.phone && !whatsappReplyClosed">
          <v-divider class="my-4" />
          <p v-if="detail.conversation.channel === 'whatsapp' && detail.conversation.replyUntil" class="text-body-2 text-medium-emphasis mb-2">
            Free WhatsApp replies until {{ formatTime(detail.conversation.replyUntil) }}.
          </p>
          <v-textarea v-model="replyText" :disabled="sending" label="Reply" rows="3" no-resize variant="outlined" density="compact" hide-details class="mb-2" />
          <v-alert v-if="replyError" type="error" variant="tonal" density="compact" class="mb-2">{{ replyError }}</v-alert>
          <v-alert v-if="replyUncertain" type="warning" variant="tonal" density="compact" class="mb-2">
            {{ detail.conversation.channel === 'whatsapp' ? 'It is not known whether the WhatsApp message was sent. Do not send it again.' : 'It is not known whether the text was sent. Do not send it again.' }}
          </v-alert>
          <v-alert v-if="quietHoursOffer" type="warning" variant="tonal" density="compact" class="mb-2">
            Texts are only sent between 9:00 AM and 8:00 PM.
          </v-alert>
          <div class="d-flex ga-2">
            <v-btn color="primary" prepend-icon="mdi-send" :loading="sending" :disabled="!replyText.trim() || replyUncertain" @click="sendReply(false)">Send reply</v-btn>
            <v-btn v-if="quietHoursOffer" color="error" prepend-icon="mdi-send" :loading="sending" :disabled="!replyText.trim()" @click="sendReply(true)">Send anyway</v-btn>
          </div>
        </template>

        <template v-if="whatsappReplyClosed && detail.conversation.family && !detail.conversation.blocked && detail.conversation.phone">
          <v-divider class="my-4" />
          <v-alert type="info" variant="tonal" density="compact">
            WhatsApp allows replies only for 24 hours after the parent's last message. Send a booking message, email or call instead.
          </v-alert>
        </template>
      </template>
    </v-card-text>
  </v-card>
</template>

<script>
import sms, { newRequestId } from "@/services/sms";
import schedule from "@/services/schedule";
import { useMainStore } from "@/stores/mainStore";

const STATUS_LABELS = { new: "New", "in-progress": "In progress", waiting: "Waiting", resolved: "Resolved" };
const OUTCOMES = [
  { title: "Appointment updated", value: "appointment-updated" },
  { title: "Answered", value: "answered" },
  { title: "No action needed", value: "no-action" },
];

export default {
  name: "FamilyTexts",
  emits: ["open-appointment"],
  setup() {
    return { store: useMainStore() };
  },
  data: () => ({
    outcomes: OUTCOMES,
    setUp: false,
    loading: false,
    error: "",
    view: "open",
    page: 1,
    conversations: [],
    total: 0,
    pageSize: 25,
    waiting: 0,
    members: [],
    selectedId: null,
    detail: null,
    detailLoading: false,
    detailError: "",
    changing: false,
    settling: false,
    openingSchedule: false,
    linkFamilyId: "",
    linkScheduleId: "",
    resolveOutcome: "",
    replyText: "",
    replyRequestId: null,
    replyError: "",
    replyUncertain: false,
    quietHoursOffer: false,
    sending: false,
    timer: null,
    left: false,
  }),
  computed: {
    hasNext() {
      return this.page * this.pageSize < this.total;
    },
    // A WhatsApp reply is free only while replyUntil is in the future.
    whatsappReplyClosed() {
      const conversation = this.detail?.conversation;
      return conversation?.channel === "whatsapp" && (!conversation.replyUntil || new Date(conversation.replyUntil).getTime() <= Date.now());
    },
  },
  watch: {
    replyText() {
      this.replyRequestId = null;
      this.quietHoursOffer = false;
    },
    "store.lab"() {
      this.stopTimer();
      this.closeDetail();
      this.setUp = false;
      this.page = 1;
      if (this.store.lab && !this.store.trainingMode) this.start();
    },
    "store.trainingMode"(training) {
      if (training) this.stopTimer();
      else if (this.store.lab) this.start();
    },
  },
  mounted() {
    if (!this.store.trainingMode) this.start();
  },
  beforeUnmount() {
    this.left = true;
    this.stopTimer();
    document.removeEventListener("visibilitychange", this.onVisibility);
  },
  methods: {
    async start() {
      document.addEventListener("visibilitychange", this.onVisibility);
      await this.loadList();
      if (this.setUp && !this.left) {
        this.loadMembers();
        this.startTimer();
      }
    },
    onVisibility() {
      if (document.hidden) this.stopTimer();
      else if (this.setUp && !this.store.trainingMode) {
        this.refreshAll();
        this.startTimer();
      }
    },
    startTimer() {
      this.stopTimer();
      this.timer = setInterval(() => {
        if (!document.hidden) this.refreshAll();
      }, 60000);
    },
    stopTimer() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    },
    async refreshAll() {
      await this.loadList();
      if (this.selectedId) await this.loadConversation(this.selectedId, true);
    },
    async loadMembers() {
      try {
        const { data } = await sms.listMembers();
        this.members = data || [];
      } catch {
        this.members = [];
      }
    },
    async loadList() {
      const lab = this.store.lab;
      this.loading = true;
      this.error = "";
      try {
        const { data } = await sms.listConversations({ view: this.view, page: this.page });
        if (lab !== this.store.lab) return;
        this.setUp = Boolean(data.setUp);
        this.conversations = data.conversations || [];
        this.total = data.total || 0;
        this.pageSize = data.pageSize || 25;
        this.waiting = data.waiting || 0;
      } catch {
        this.error = "Unable to load texts.";
      } finally {
        this.loading = false;
      }
    },
    changeView() {
      this.page = 1;
      this.selectedId = null;
      this.detail = null;
      this.loadList();
    },
    previousPage() {
      if (this.page > 1) {
        this.page -= 1;
        this.loadList();
      }
    },
    nextPage() {
      if (this.hasNext) {
        this.page += 1;
        this.loadList();
      }
    },
    async openConversation(id) {
      this.selectedId = id;
      this.detail = null;
      await this.loadConversation(id);
    },
    closeDetail() {
      this.selectedId = null;
      this.detail = null;
    },
    async loadConversation(id, keepReply = false) {
      this.detailLoading = true;
      this.detailError = "";
      try {
        const { data } = await sms.getConversation(id);
        if (id !== this.selectedId) return;
        this.detail = data;
        if (!keepReply) {
          this.replyText = "";
          this.replyRequestId = null;
          this.replyError = "";
          this.replyUncertain = false;
          this.quietHoursOffer = false;
          this.linkFamilyId = "";
          this.linkScheduleId = "";
          this.resolveOutcome = "";
        }
      } catch (error) {
        if (id !== this.selectedId) return;
        this.detailError = error.response?.data?.message || "Unable to load this text.";
      } finally {
        this.detailLoading = false;
      }
    },
    applyDetail(data) {
      this.detail = data;
      this.replyError = "";
      this.replyUncertain = false;
      this.quietHoursOffer = false;
      this.linkFamilyId = "";
      this.linkScheduleId = "";
      this.resolveOutcome = "";
    },
    async change(changes) {
      this.changing = true;
      this.detailError = "";
      try {
        const { data } = await sms.changeConversation(this.detail.conversation.id, changes);
        this.applyDetail(data);
        await this.loadList();
      } catch (error) {
        if (error.response?.data?.code === "NEW_TEXT") {
          await this.loadConversation(this.detail.conversation.id, true);
          this.detailError = error.response.data.message || "A new text arrived. Read it before resolving.";
        } else {
          this.detailError = error.response?.data?.message || "The change was not saved.";
        }
      } finally {
        this.changing = false;
      }
    },
    assign(assigneeId) {
      if (!this.detail || Number(assigneeId || 0) === Number(this.detail.conversation.assignee?.id || 0)) return;
      this.change({ assigneeId: assigneeId ?? null });
    },
    async linkFamily() {
      const familyId = Number(this.linkFamilyId);
      if (!Number.isSafeInteger(familyId) || familyId <= 0) {
        this.detailError = "Enter a family ID.";
        return;
      }
      const changes = { familyId };
      if (this.linkScheduleId) {
        const scheduleId = Number(this.linkScheduleId);
        if (!Number.isSafeInteger(scheduleId) || scheduleId <= 0) {
          this.detailError = "Enter a schedule ID, or leave it blank.";
          return;
        }
        changes.scheduleId = scheduleId;
      }
      await this.change(changes);
    },
    resolve() {
      if (!this.resolveOutcome) return;
      this.change({
        status: "resolved",
        outcome: this.resolveOutcome,
        seenInboundAt: this.detail.conversation.lastInboundAt,
      });
    },
    async settle(messageId, sent) {
      this.settling = true;
      this.detailError = "";
      try {
        await sms.settleMessage(messageId, sent);
        await this.loadConversation(this.detail.conversation.id);
        await this.loadList();
      } catch (error) {
        this.detailError = error.response?.data?.message || "Unable to update this text.";
      } finally {
        this.settling = false;
      }
    },
    async openAppointment() {
      const scheduleId = this.detail?.conversation.scheduleId;
      if (!scheduleId) return;
      this.openingSchedule = true;
      try {
        const { data } = await schedule.search({ id: scheduleId, trainingMode: this.store.trainingMode, limit: 1 });
        const row = (data.schedules || []).find((item) => String(item.id) === String(scheduleId));
        if (!row) {
          this.detailError = "The linked appointment could not be found.";
          return;
        }
        this.$emit("open-appointment", row);
      } catch {
        this.detailError = "Unable to open the linked appointment.";
      } finally {
        this.openingSchedule = false;
      }
    },
    async sendReply(outsideHours) {
      if (this.sending || !this.replyText.trim() || this.replyUncertain) return;
      if (!this.replyRequestId) this.replyRequestId = newRequestId();
      const id = this.detail.conversation.id;
      this.sending = true;
      this.replyError = "";
      try {
        const { data } = await sms.replyConversation(id, {
          body: this.replyText,
          requestId: this.replyRequestId,
          outsideHours,
        });
        // Staff opened another conversation meanwhile; its draft is not this one.
        if (id !== this.selectedId) return void this.loadList();
        if (["uncertain", "pending", "dispatching"].includes(data.state)) {
          this.replyUncertain = true;
        } else if (["accepted", "sent", "delivered"].includes(data.state)) {
          this.replyText = "";
          this.replyRequestId = null;
          await this.loadConversation(this.detail.conversation.id, true);
          await this.loadList();
        } else if (["failed", "undelivered"].includes(data.state)) {
          // Certainly not sent, so another try is a new text.
          this.replyRequestId = null;
          this.replyError = `The text failed${data.errorCode ? ` (${data.errorCode})` : ""}.`;
        }
      } catch (error) {
        if (id !== this.selectedId) return;
        const reasons = error.response?.data?.reasons || [];
        if (reasons.includes("QUIET_HOURS") || reasons.some((reason) => reason.code === "QUIET_HOURS")) {
          this.quietHoursOffer = true;
          this.replyError = error.response.data.message || "Texts are only sent between 9:00 AM and 8:00 PM.";
        } else {
          this.quietHoursOffer = false;
          this.replyError = error.response?.data?.message || "The reply could not be sent.";
        }
      } finally {
        this.sending = false;
      }
    },
    channelLabel(channel) {
      return channel === "whatsapp" ? "WhatsApp" : "Text";
    },
    statusLabel(status) {
      return STATUS_LABELS[status] || status;
    },
    statusColor(status) {
      return { new: "primary", "in-progress": "success", waiting: "warning", resolved: "grey" }[status] || "primary";
    },
    stateColor(state) {
      return { failed: "error", undelivered: "error", uncertain: "warning", delivered: "success", accepted: "primary", sent: "primary" }[state] || "grey";
    },
    formatTime(value) {
      return value ? new Date(value).toLocaleString() : "";
    },
  },
};
</script>

<style scoped>
.message-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
