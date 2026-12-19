<template>
  <v-alert v-if="!enabled && error && !store.trainingMode" type="warning" class="mb-4">
    {{ error }} <v-btn variant="text" @click="refreshReplies">Retry</v-btn>
  </v-alert>
  <div v-if="enabled && !store.trainingMode" class="mb-4">
    <v-btn prepend-icon="mdi-email-arrow-left-outline" variant="tonal" color="primary" @click="open = true">
      Family replies
    </v-btn>
    <v-btn variant="text" icon="mdi-refresh" aria-label="Refresh bookings with replies" :loading="loading || checking" @click="refreshReplies" />
    <v-alert v-if="!open && (error || syncWarning)" class="mt-2" type="warning" density="compact">
      {{ error || syncWarning }} Check Gmail for recent replies.
    </v-alert>
    <v-table v-if="bookings.length" class="mt-2" density="comfortable">
      <thead><tr><th>Family</th><th>Appointment</th><th>Latest parent reply</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        <tr v-for="booking in bookings" :key="booking.scheduleId">
          <td>{{ booking.family }}</td>
          <td>#{{ booking.scheduleId }} · {{ booking.appointmentTime ? formatDate(booking.appointmentTime) : 'No time set' }}</td>
          <td>{{ formatDate(booking.lastReplyAt) }}</td>
          <td>{{ statuses[booking.status] }}</td>
          <td>
            <v-btn size="small" variant="text" prepend-icon="mdi-email-outline"
              :aria-label="`Preview email from ${booking.family}`" @click="previewEmail(booking)">Preview</v-btn>
            <v-btn size="small" variant="tonal" :disabled="busy" @click="openAppointment(booking)">Open appointment</v-btn>
          </td>
        </tr>
      </tbody>
    </v-table>
    <v-dialog :model-value="Boolean(previewBooking)" max-width="720" scrollable
      aria-label="Latest family reply" @update:model-value="value => { if (!value) closePreview(); }">
      <v-card v-if="previewBooking">
        <v-toolbar density="compact" color="transparent">
          <v-toolbar-title>Latest family reply</v-toolbar-title>
          <v-btn icon="mdi-close" aria-label="Close email preview" @click="closePreview" />
        </v-toolbar>
        <v-card-text style="overflow-wrap: anywhere">
          <div class="text-caption mb-3">{{ previewBooking.family }} · Appointment #{{ previewBooking.scheduleId }}</div>
          <v-alert v-if="previewError" type="warning" density="compact">{{ previewError }}</v-alert>
          <template v-else-if="preview">
            <section v-if="preview.aiProvider" class="bg-blue-lighten-5 rounded pa-4 mb-4" aria-live="polite">
              <div class="d-flex align-center ga-2 mb-2">
                <v-icon size="small" icon="mdi-lightbulb-outline" />
                <strong>AI summary</strong>
              </div>
              <template v-if="guidance">
                <p>{{ guidance.summary }}</p>
                <p v-if="guidance.requestedTime" class="mt-2"><strong>Family’s timing</strong> · “{{ guidance.requestedTime }}”</p>
                <p class="text-body-2 mt-2">Current schedule · {{ guidance.status }}{{ guidance.currentVisit ? ' · ' + guidance.currentVisit : '' }}</p>
                <v-divider class="my-3" />
                <strong>Suggested next step</strong>
                <p>{{ guidance.nextStep }}</p>
                <p class="text-caption mt-2">Verify against the email below. No changes have been made.</p>
              </template>
              <div v-else-if="summarizing" class="d-flex align-center ga-2">
                <v-progress-circular indeterminate size="16" width="2" /> Reviewing the reply…
              </div>
              <template v-else>
                <p class="text-body-2">{{ guidanceError || 'Send the reply text to Groq for scheduling guidance?' }}</p>
                <v-btn v-if="!staleReply" size="small" variant="tonal" class="mt-2" @click="summarize">
                  {{ guidanceError ? 'Retry summary' : 'Summarize with Groq' }}
                </v-btn>
              </template>
            </section>
            <h3 class="text-subtitle-1 font-weight-bold">{{ preview.subject }}</h3>
            <div class="text-body-2">{{ preview.from }}</div>
            <div class="text-caption">{{ formatDate(preview.receivedAt) }}</div>
            <v-divider class="my-4" />
            <p v-if="preview.snippetOnly" class="text-caption mb-2">Only a short excerpt is available.</p>
            <div class="text-body-1" style="white-space: pre-wrap">{{ preview.text || "No readable message text. Attachments are not shown." }}</div>
          </template>
          <v-progress-linear v-else indeterminate aria-label="Loading email preview" />
        </v-card-text>
        <v-card-actions>
          <v-btn v-if="previewError" @click="previewEmail(previewBooking)">Retry</v-btn>
          <v-spacer />
          <v-btn @click="closePreview">Close</v-btn>
          <v-btn v-if="preview" color="primary" variant="flat" :loading="busy" :disabled="staleReply"
            @click="openAppointment(previewBooking)">Open appointment</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog v-model="open" max-width="850" scrollable>
      <v-card>
        <v-toolbar density="compact" color="transparent">
          <v-toolbar-title>Family replies</v-toolbar-title>
          <v-btn icon="mdi-refresh" aria-label="Refresh replies" :loading="checking" :disabled="loading" @click="refreshReplies" />
          <v-btn icon="mdi-close" aria-label="Close family replies" @click="open = false" />
        </v-toolbar>
        <v-card-text>
          <v-alert v-if="error" type="error" density="compact" class="mb-3">{{ error }}</v-alert>
          <v-alert v-if="syncWarning" type="warning" density="compact" class="mb-3">
            {{ syncWarning }} Check Gmail for recent replies.
          </v-alert>
          <v-alert v-if="pendingSends.length" type="warning" density="compact" class="mb-3">
            <p class="mb-2">
              Gmail did not confirm {{ pendingSends.length === 1 ? 'this email' : 'these emails' }}.
              Look for {{ pendingSends.length === 1 ? 'it' : 'each one' }} in the lab's Sent mail before choosing.
              Choosing <strong>Not sent</strong> lets a reminder send again.
            </p>
            <div v-for="send in pendingSends" :key="send.id" class="d-flex flex-wrap align-center ga-2 mb-1">
              <span class="text-body-2">
                {{ send.family || send.recipient }}
                <span v-if="send.appointmentTime"> · appointment {{ formatDate(send.appointmentTime) }}</span>
                · sent {{ formatDate(send.sentAt) }}
              </span>
              <v-spacer />
              <v-btn size="small" variant="tonal" :disabled="busy" @click="resolveSend(send, 'found')">Found in Sent mail</v-btn>
              <v-btn size="small" variant="tonal" :disabled="busy" @click="resolveSend(send, 'not-sent')">Not sent</v-btn>
            </div>
          </v-alert>
          <div class="d-flex align-center flex-wrap ga-3 mb-3">
            <v-btn-toggle v-model="view" mandatory density="compact" color="primary">
              <v-btn value="open">Open</v-btn>
              <v-btn value="other">Delivery and automatic<span v-if="otherCount">&nbsp;({{ otherCount }})</span></v-btn>
              <v-btn value="resolved">Resolved</v-btn>
            </v-btn-toggle>
            <span v-if="lastSync" class="text-caption">Last synced {{ formatDate(lastSync) }}</span>
          </div>
          <v-progress-linear v-if="loading" indeterminate color="primary" />
          <p v-if="!loading && !items.length && !error">{{ emptyText }}</p>
          <v-card v-for="item in items" :key="item.id" variant="outlined" class="mb-3">
            <v-card-text>
              <div class="d-flex flex-wrap align-center ga-2">
                <strong>{{ item.family || (item.ambiguous ? 'Needs appointment match' : 'Appointment unavailable') }}</strong>
                <v-chip size="small">{{ statuses[item.status] }}</v-chip>
                <v-chip v-if="item.kind !== 'parent'" size="small" color="warning">{{ item.kind === 'bounce' ? 'Delivery failure' : 'Automatic reply' }}</v-chip>
                <v-chip v-if="item.followUp" size="small" color="info">Follow-up after resolved</v-chip>
              </div>
              <div class="text-body-2 mt-1">
                {{ formatDate(item.lastReplyAt) }}
                <span v-if="item.lastReplyAt !== item.receivedAt"> (first reply {{ formatDate(item.receivedAt) }})</span>
                <span v-if="item.scheduleId"> · Booking #{{ item.scheduleId }}</span>
                <span v-if="item.appointmentTime"> · {{ formatDate(item.appointmentTime) }}</span>
                <span v-if="item.assignee"> · {{ item.assignee }}</span>
                <span v-if="item.outcome"> · {{ outcomes.find(option => option.value === item.outcome)?.title }}</span>
              </div>
              <div class="d-flex flex-wrap ga-2 mt-3">
                <v-btn :href="item.gmailUrl" target="_blank" rel="noopener noreferrer" size="small" variant="tonal">Open in Gmail</v-btn>
                <v-btn v-if="item.scheduleId" size="small" variant="tonal" :disabled="busy" @click="openAppointment(item)">
                  Open appointment
                </v-btn>
                <template v-if="item.status !== 'resolved'">
                  <v-btn v-if="!item.assigneeId" size="small" color="primary" :disabled="busy" @click="update(item, 'claim')">Claim</v-btn>
                  <v-btn v-if="owns(item) || (item.assigneeId && isManager)" size="small" :disabled="busy" @click="update(item, 'release')">Release</v-btn>
                  <v-menu v-if="isManager">
                    <template #activator="{ props }">
                      <v-btn v-bind="props" size="small" :disabled="busy || !assignable(item).length">Assign</v-btn>
                    </template>
                    <v-list density="compact">
                      <v-list-item v-for="member in assignable(item)" :key="member.id" :title="member.Name"
                        @click="update(item, 'assign', { assigneeId: member.id })" />
                    </v-list>
                  </v-menu>
                  <v-btn v-if="owns(item) && item.status !== 'waiting'" size="small" :disabled="busy" @click="update(item, 'waiting')">Waiting for parent</v-btn>
                </template>
              </div>
              <template v-if="owns(item) && item.status !== 'resolved'">
                <v-form v-if="item.ambiguous" class="d-flex align-center ga-2 mt-3" @submit.prevent="update(item, 'link', { scheduleId: links[item.id] })">
                  <v-autocomplete v-model="links[item.id]" :items="scheduleOptions" item-title="title" item-value="id"
                    label="Find the family's booking" placeholder="Family name or email" density="compact" hide-details
                    no-filter :loading="searching" no-data-text="Type at least 2 letters of a name or email"
                    @update:search="searchSchedules" />
                  <v-btn type="submit" :disabled="busy || !links[item.id]">Link booking</v-btn>
                </v-form>
                <div class="d-flex align-center ga-2 mt-3">
                  <v-select v-model="selectedOutcomes[item.id]" :items="item.scheduleId ? outcomes : outcomes.slice(1)" label="Outcome" density="compact" hide-details />
                  <v-btn color="primary" :disabled="busy || !selectedOutcomes[item.id]" @click="update(item, 'resolved', { outcome: selectedOutcomes[item.id] })">Resolve</v-btn>
                </div>
              </template>
            </v-card-text>
          </v-card>
          <div v-if="offset || hasMore" class="d-flex justify-end ga-2">
            <v-btn :disabled="!offset || loading" @click="page(-25)">Previous</v-btn>
            <v-btn :disabled="!hasMore || loading" @click="page(25)">Next</v-btn>
          </div>
        </v-card-text>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { startReplyChecks } from "@/utils/replyChecks";
import api from "@/services/api";
import { useMainStore } from "@/stores/mainStore";
import { refreshDeliveryFailures } from "@/utils/deliveryFailures";

const previewBooking = ref(null);
const preview = ref(null);
const previewError = ref("");
const guidance = ref(null);
const guidanceError = ref("");
const summarizing = ref(false);
const staleReply = ref(false);
let previewRequest = 0;

async function summarize() {
  const requestId = previewRequest;
  if (summarizing.value || !preview.value?.aiProvider) return;
  summarizing.value = true;
  guidanceError.value = "";
  try {
    const { data } = await api().post(`family-email-replies/${previewBooking.value.id}/guidance`, {
      provider: preview.value.aiProvider, replyId: preview.value.replyId, scheduleId: previewBooking.value.scheduleId,
    }, { params: { lab: store.lab }, timeout: 60000 });
    if (requestId !== previewRequest) return;
    if (data) guidance.value = data;
    else preview.value.aiProvider = null;
  } catch (failure) {
    if (requestId !== previewRequest) return;
    staleReply.value = failure.response?.status === 409;
    guidanceError.value = staleReply.value
      ? "A newer reply or appointment is available. Reopen Preview."
      : "AI guidance is unavailable. Review the original email below.";
  } finally {
    if (requestId === previewRequest) summarizing.value = false;
  }
}

function closePreview() {
  previewRequest++;
  guidance.value = null;
  guidanceError.value = "";
  staleReply.value = false;
  summarizing.value = false;
  previewBooking.value = null;
  preview.value = null;
  previewError.value = "";
}

async function previewEmail(booking) {
  closePreview();
  const requestId = previewRequest;
  previewBooking.value = booking;
  try {
    const { data } = await api().get(`family-email-replies/${booking.id}/preview`, { params: { lab: store.lab } });
    if (requestId !== previewRequest) return;
    preview.value = data;
    if (data.aiProvider && data.aiProvider !== "groq") summarize();
  } catch (failure) {
    if (requestId === previewRequest) previewError.value = failure.response?.data?.message || "Unable to preview this email.";
  }
}

const emit = defineEmits(["open-appointment"]);
const store = useMainStore();
const enabled = ref(false);
const open = ref(false);
const loading = ref(false);
const checking = ref(false);
const checkFailed = ref(false);
let checks;
function refreshReplies() {
  return checks?.refresh();
}
const busy = ref(false);
const searching = ref(false);
const error = ref("");
const items = ref([]);
const bookings = ref([]);
const view = ref("open");
const offset = ref(0);
const hasMore = ref(false);
const otherCount = ref(0);
const mailboxes = ref([]);
const pendingSends = ref([]);
const members = ref([]);
const scheduleOptions = ref([]);
const links = ref({});
const selectedOutcomes = ref({});
const statuses = { new: "New", "in-progress": "In progress", waiting: "Waiting for parent", resolved: "Resolved" };
const outcomes = [
  { title: "Appointment updated", value: "appointment-updated" },
  { title: "Answered", value: "answered" },
  { title: "No action needed", value: "no-action" },
];
const emptyText = computed(() => ({
  open: "No open replies.", other: "No delivery failures or automatic replies.", resolved: "No resolved replies.",
})[view.value]);
const lastSync = computed(() => mailboxes.value[0]?.lastSuccessAt);
const syncWarning = computed(() => {
  const current = mailboxes.value[0];
  if (current?.syncError) return current.syncError + ".";
  if (checkFailed.value) return "Could not refresh Gmail replies. DRDB will retry in five minutes.";
  if (!lastSync.value && checking.value) return "";
  if (!lastSync.value) return "Reply sync has yet to complete.";
  if (Date.now() - Date.parse(lastSync.value) > 15 * 60 * 1000) return "Reply sync is overdue.";
  return "";
});
const owns = item => Number(item.assigneeId) === Number(store.userID);
const isManager = computed(() => ["Admin", "PI", "Lab manager"].includes(store.role));
const assignable = item => members.value.filter(member => member.id !== item.assigneeId);
const formatDate = value => new Date(value).toLocaleString();

let request = 0;
async function load() {
  if (!store.lab || store.trainingMode) return;
  const token = ++request;
  const lab = store.lab;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await api().get("family-email-replies", {
      params: { lab, view: view.value, offset: offset.value },
    });
    if (token !== request || lab !== store.lab) return;
    enabled.value = data.enabled;
    items.value = data.items || [];
    bookings.value = data.bookings || [];
    hasMore.value = Boolean(data.hasMore);
    otherCount.value = data.otherCount || 0;
    mailboxes.value = data.mailboxes || [];
    pendingSends.value = data.pendingSends || [];
    if (data.enabled && isManager.value && !members.value.length) loadMembers(lab);
    // Keep "Email bounced" markers on the booking table in step with the queue.
    if (data.enabled && open.value) refreshDeliveryFailures(lab, store.trainingMode);
  } catch {
    if (token === request) error.value = "Unable to load the reply queue.";
  } finally {
    if (token === request) loading.value = false;
  }
}

async function loadMembers(lab) {
  try {
    const { data } = await api().get("family-email-replies/members", { params: { lab } });
    if (lab === store.lab) members.value = data;
  } catch {
    // Assigning stays unavailable; claiming and releasing still work.
  }
}

let searchTimer;
let searchRequest = 0;
function searchSchedules(term) {
  clearTimeout(searchTimer);
  if (!term || term.trim().length < 2) return;
  searchTimer = setTimeout(async () => {
    const token = ++searchRequest;
    const lab = store.lab;
    searching.value = true;
    try {
      const { data } = await api().get("family-email-replies/schedules", { params: { lab, q: term.trim() } });
      if (token !== searchRequest || lab !== store.lab) return;
      scheduleOptions.value = data.map(row => ({
        id: row.id,
        title: [row.family, row.studies.join(", "), row.status,
          row.appointmentTime ? formatDate(row.appointmentTime) : "No time set", `#${row.id}`].filter(Boolean).join(" · "),
      }));
    } catch {
      if (token === searchRequest) error.value = "Unable to search bookings.";
    } finally {
      if (token === searchRequest) searching.value = false;
    }
  }, 300);
}

async function update(item, action, values = {}) {
  const lab = store.lab;
  busy.value = true;
  try {
    await api().patch(`family-email-replies/${item.id}`, { action, lastReplyAt: item.lastReplyAt, ...values }, { params: { lab } });
    if (lab === store.lab) await load();
  } catch (failure) {
    if (lab === store.lab) error.value = failure.response?.data?.message || "Unable to update the reply.";
  } finally {
    busy.value = false;
  }
}

async function resolveSend(send, action) {
  const lab = store.lab;
  busy.value = true;
  try {
    await api().post(`family-email-replies/sends/${send.id}`, { action }, { params: { lab } });
    if (lab === store.lab) await load();
  } catch (failure) {
    if (lab === store.lab) error.value = failure.response?.data?.message || "Unable to update the email.";
  } finally {
    busy.value = false;
  }
}

async function openAppointment(item) {
  const fromPreview = Boolean(previewBooking.value);
  const requestId = previewRequest;
  const lab = store.lab;
  busy.value = true;
  try {
    const { data } = await api().get(`family-email-replies/${item.id}/schedule`, { params: { lab } });
    if (lab !== store.lab || (fromPreview && requestId !== previewRequest)) return;
    if (fromPreview) {
      if (data.id !== item.scheduleId) {
        previewError.value = "The linked appointment changed. Refresh Family replies.";
        return;
      }
      closePreview();
    }
    open.value = false;
    emit("open-appointment", data);
  } catch (failure) {
    if (lab !== store.lab || (fromPreview && requestId !== previewRequest)) return;
    const target = fromPreview ? previewError : error;
    target.value = failure.response?.data?.message || "Unable to open the linked appointment.";
  } finally {
    busy.value = false;
  }
}

function page(delta) {
  offset.value += delta;
  load();
}

watch(() => [store.lab, store.trainingMode, store.token], ([lab, training, token], _, onCleanup) => {
  request++;
  searchRequest++;
  clearTimeout(searchTimer);
  error.value = "";
  items.value = [];
  bookings.value = [];
  links.value = {};
  selectedOutcomes.value = {};
  searching.value = false;
  open.value = false;
  enabled.value = false;
  offset.value = 0;
  members.value = [];
  scheduleOptions.value = [];
  mailboxes.value = [];
  checking.value = false;
  checkFailed.value = false;
  loading.value = false;
  if (!lab || training || !token) return;
  let current = true;
  onCleanup(() => {
    closePreview();
    current = false;
    request++;
    checks?.stop();
    checks = undefined;
  });
  checks = startReplyChecks(async () => {
    checking.value = true;
    // Show saved replies immediately and avoid Gmail requests for disabled labs.
    if (!enabled.value) await load();
    if (!current || !enabled.value) return true;
    const { data } = await api().post("family-email-replies/check-replies", {}, {
      params: { lab }, timeout: 90000,
    });
    return data.complete;
  }, async complete => {
    checkFailed.value = !complete;
    if (enabled.value) await load();
    if (current) checking.value = false;
  });
}, { immediate: true });
watch(open, value => { if (value) load(); });
watch(view, () => { offset.value = 0; if (open.value) load(); });
</script>
