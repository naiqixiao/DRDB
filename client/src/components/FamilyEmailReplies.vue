<template>
  <v-alert v-if="!enabled && error && (!store.trainingMode || practice)" type="warning" class="mb-4">
    {{ error }} <v-btn variant="text" @click="refreshReplies">Retry</v-btn>
  </v-alert>
  <v-card v-if="enabled && (!store.trainingMode || practice)" class="ds-card mb-6" variant="flat">
    <!-- Collapsible like Upcoming Appointments; the queue button and refresh stay in the header. -->
    <v-toolbar color="transparent" density="compact" class="px-2" style="cursor: pointer"
      @click="tablesExpanded = !tablesExpanded">
      <v-icon class="mr-2" color="primary">mdi-email-arrow-left-outline</v-icon>
      <span class="text-subtitle-1 font-weight-bold"
        style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))">
        Family Communication
      </span>
      <v-chip v-if="practice" size="small" color="primary" class="ml-2">{{bookings.filter(b=>b.status==="new").length}} new</v-chip>
      <v-btn
        variant="text"
        icon="mdi-refresh"
        size="small"
        class="ml-1"
        aria-label="Refresh bookings with replies"
        :loading="loading || checking"
        @click.stop="refreshReplies"
      />
      <template v-if="!tablesExpanded">
        <v-chip size="small" variant="tonal" class="ml-2">{{ $countLabel(bookings.length, "reply", "replies") }}</v-chip>
        <v-chip size="small" variant="tonal" class="ml-2">{{ $countLabel(timeOffers.length, "offer") }}</v-chip>
      </template>
      <v-spacer />
      <v-btn
        prepend-icon="mdi-email-arrow-left-outline"
        variant="tonal"
        color="primary"
        size="small"
        @click.stop="open = true"
      >
        Family replies
      </v-btn>
      <v-btn
        :icon="tablesExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
        variant="text"
        size="small"
        aria-label="Family communication tables"
        :aria-expanded="tablesExpanded"
      />
    </v-toolbar>
    <v-alert
      v-if="!open && (error || syncWarning)"
      class="mx-4 mb-2"
      type="warning"
      density="compact"
    >
      {{ error || syncWarning }} Check Gmail for recent replies.
    </v-alert>
    <v-expand-transition>
    <div v-show="tablesExpanded">
    <v-divider />
    <v-card-text class="pt-2 pb-4">
    <v-tabs v-model="tableTab" color="primary" density="compact" class="mt-2"
      aria-label="Family communication">
      <v-tab value="emails" aria-controls="family-email-table">
        Email replies ({{ bookings.length }})
      </v-tab>
      <v-tab value="offers" aria-controls="family-offer-table">
        Time offers ({{ timeOffers.length }})
      </v-tab>
    </v-tabs>
    <v-data-table
      v-show="tableTab === 'emails'"
      id="family-email-table"
      aria-label="Latest email replies by booking"
      no-data-text="No open email replies."
      class="reply-table mt-3"
      :headers="bookingHeaders"
      :items="bookings"
      item-value="id"
      density="compact"
      mobile-breakpoint="sm"
      v-model:page="emailPage"
      :items-per-page="PAGE_ROWS"
      hide-default-footer
    >
      <template #bottom>
        <TablePager v-model:page="emailPage" :total="bookings.length" label="replies" />
      </template>
      <template #item.family="{ item }">
        <strong>{{ item.family || "Unknown family" }}</strong>
        <div v-if="practice" class="text-body-2">{{item.subject}}</div>
        <div class="text-caption text-medium-emphasis">Booking #{{ item.scheduleId }}</div>
      </template>
      <template #item.appointmentTime="{ item }">
        {{ item.appointmentTime ? formatDate(item.appointmentTime) : "No time set" }}
        <div v-if="practice" class="text-caption">{{item.scheduleStatus}}</div>
      </template>
      <template #item.lastReplyAt="{ item }">
        {{ formatDate(item.lastReplyAt) }}
      </template>
      <template #item.status="{ item }">
        <v-chip size="small" variant="tonal" :color="statusColors[item.status]">
          {{ statuses[item.status] }}
        </v-chip>
        <div class="text-caption text-medium-emphasis mt-1">
          {{ item.assigneeId ? (owns(item) ? "Assigned to you" : item.assignee || "Assigned") : "Unassigned" }}
        </div>
      </template>
      <template #item.actions="{ item }">
        <div class="reply-actions d-flex align-center flex-wrap ga-1">
          <v-btn size="small" variant="text" color="primary" prepend-icon="mdi-email-outline"
            :aria-label="`Preview email from ${item.family}`" @click="previewEmail(item)">
            Preview
          </v-btn>
          <v-btn v-if="item.gmailUrl" size="small" variant="text" color="primary"
            prepend-icon="mdi-open-in-new" :href="item.gmailUrl" target="_blank" rel="noopener"
            :aria-label="`Open in Gmail · ${item.family || 'family'}`">Gmail</v-btn>
          <v-btn v-if="practice && item.id===10 && !item.updatedAt" size="small" variant="tonal" color="primary" @click="practiceAction(item,'defer')">Defer follow-up</v-btn>
          <v-btn v-else-if="practice && item.id===1 && !item.hasOffer" size="small" variant="tonal" color="primary" @click="practiceAction(item,'offer')">Offer times</v-btn>
          <v-btn v-else size="small" variant="tonal" color="primary" :disabled="busy"
            @click="openAppointment(item)">Open appointment</v-btn>
          <v-btn v-if="practice && item.updatedAt" color="success" size="small" :disabled="busy" @click="update(item,'resolved',{outcome:'appointment-updated'})">Resolve</v-btn>
          <ReplyAssignmentActions :item="item" :members="members" :manager="isManager"
            :owned="owns(item)" :busy="busy" @update="update" />
        </div>
      </template>
    </v-data-table>
    <v-data-table
      v-show="tableTab === 'offers'"
      id="family-offer-table"
      aria-label="Time offer status"
      class="reply-table mt-3"
      :headers="offerHeaders"
      :items="timeOffers"
      item-value="scheduleId"
      density="compact"
      mobile-breakpoint="sm"
      v-model:page="offerPage"
      :items-per-page="PAGE_ROWS"
      hide-default-footer
      no-data-text="No current time offers sent through DRDB."
    >
      <template #bottom>
        <TablePager v-model:page="offerPage" :total="timeOffers.length" label="offers" />
      </template>
      <template #item.family="{ item }">
        <strong>{{ item.family || "Unknown family" }}</strong>
        <div class="text-caption text-medium-emphasis">Booking #{{ item.scheduleId }}</div>
      </template>
      <template #item.sentAt="{ item }">{{ formatDate(item.sentAt) }}</template>
      <template #item.expiresAt="{ item }">
        {{ item.expiresAt ? formatDate(item.expiresAt) : "—" }}
      </template>
      <template #item.responded="{ item }">
        <OfferResponseStatus :offer="item" />
      </template>
      <template #item.actions="{ item }">
        <div class="reply-actions">
          <v-btn size="small" variant="tonal" color="primary" :disabled="busy"
            @click="openAppointment(item)">Open appointment</v-btn>
        </div>
      </template>
    </v-data-table>
    </v-card-text>
    </div>
    </v-expand-transition>
    <v-dialog
      :model-value="Boolean(previewBooking)"
      :persistent="composing || busy"
      max-width="720"
      scrollable
      aria-label="Email preview"
      @update:model-value="
        (value) => {
          if (!value) closePreview();
        }
      "
    >
      <v-card v-if="previewBooking">
        <v-toolbar density="compact" color="transparent">
          <v-toolbar-title>Email preview</v-toolbar-title>
          <v-btn
            icon="mdi-close"
            aria-label="Close email preview"
            :disabled="busy || composing"
            @click="closePreview"
          />
        </v-toolbar>
        <v-card-text style="overflow-wrap: anywhere">
          <div class="text-caption mb-3">
            {{ previewBooking.family
            }}<span v-if="previewBooking.scheduleId">
              · Appointment #{{ previewBooking.scheduleId }}</span
            >
            <span v-if="previewBooking.status === 'resolved'"> · Resolved</span>
          </div>
          <v-alert v-if="previewError" type="warning" density="compact">{{
            previewError
          }}</v-alert>
          <template v-else-if="preview">
            <section
              v-if="preview.aiProvider && (guidance || aiStatus.email.available)"
              class="bg-blue-lighten-5 rounded pa-4 mb-4"
              aria-live="polite"
            >
              <div class="d-flex align-center ga-2 mb-2">
                <v-icon size="small" icon="mdi-lightbulb-outline" />
                <strong>AI summary</strong>
              </div>
              <template v-if="guidance">
                <p>{{ guidance.summary }}</p>
                <p v-if="guidance.requestedTime" class="mt-2">
                  <strong>Family’s timing</strong> · “{{ guidance.requestedTime }}”
                </p>
                <p v-if="guidance.status" class="text-body-2 mt-2">
                  Current schedule · {{ guidance.status
                  }}{{ guidance.currentVisit ? " · " + guidance.currentVisit : "" }}
                </p>
                <v-divider class="my-3" />
                <strong>Suggested next step</strong>
                <p>{{ guidance.nextStep }}</p>
                <p class="text-caption mt-2">
                  Verify against the email below. No changes have been made.
                </p>
              </template>
              <div v-else-if="summarizing" class="d-flex align-center ga-2">
                <v-progress-circular indeterminate size="16" width="2" />
                Reviewing the reply…
              </div>
              <template v-else>
                <p class="text-body-2">
                  {{
                    guidanceError ||
                    "Send the reply text to Groq for scheduling guidance?"
                  }}
                </p>
                <v-btn
                  v-if="!staleReply"
                  size="small"
                  variant="tonal"
                  class="mt-2"
                  @click="summarize"
                >
                  {{ guidanceError ? "Retry summary" : "Summarize with Groq" }}
                </v-btn>
              </template>
            </section>
            <h3 class="text-subtitle-1 font-weight-bold">
              {{ preview.subject }}
            </h3>
            <div class="text-body-2">{{ preview.from }}</div>
            <div class="text-caption">{{ formatDate(preview.receivedAt) }}</div>
            <v-divider class="my-4" />
            <p v-if="preview.snippetOnly" class="text-caption mb-2">
              Only a short excerpt is available.
            </p>
            <template v-if="replyParts">
              <section class="family-message rounded pa-4">
                <h4 class="text-subtitle-2 font-weight-bold mb-2">Family’s reply</h4>
                <div class="text-body-1" style="white-space: pre-wrap">
                  {{ replyParts.reply }}
                </div>
              </section>
              <details v-if="replyParts.history" class="mt-4 text-body-2">
                <summary class="text-medium-emphasis cursor-pointer py-2">
                  Quoted email history
                </summary>
                <div
                  class="text-medium-emphasis pl-3 border-s"
                  style="white-space: pre-wrap"
                >
                  {{ replyParts.history }}
                </div>
              </details>
            </template>
            <div v-else class="text-body-1" style="white-space: pre-wrap">
              {{ preview.text || "No readable message text. Attachments are not shown." }}
            </div>
            <template v-if="practice">
              <p class="mt-3 text-caption">Simulated conversation · No reply leaves this workspace.</p>
              <details v-if="preview.history?.length" class="my-2">
                <summary>Conversation history</summary>
                <div v-for="(message,index) in preview.history" :key="index" class="pa-3 mt-2 bg-grey-lighten-4 rounded">
                  <strong>{{message.from==='parent'?'Family':'You'}}</strong> · {{formatDate(message.at)}}
                  <p style="white-space:pre-wrap">{{message.text}}</p>
                </div>
              </details>
            </template>
            <section v-if="composing" ref="composer" class="mt-4 pa-4 rounded border">
              <h3 class="text-subtitle-1 font-weight-bold">Reply to family</h3>
              <div class="text-body-2">From {{ preview.compose.from }}</div>
              <div class="text-body-2">To <strong>{{ preview.compose.recipient }}</strong></div>
              <div class="text-body-2 mb-3">{{ preview.compose.subject || "(No subject)" }}</div>
              <v-alert v-if="preview.compose.differentRecipient" type="warning" density="compact" class="mb-3">
                The email requests replies at a different address from the sender. Verify the recipient before sending.
              </v-alert>
              <div v-if="!practice" class="d-flex align-center ga-2 mb-3">
                <span class="text-caption">Reply template</span>
                <v-btn size="small" variant="tonal" color="primary" prepend-icon="mdi-calendar-multiple"
                  :disabled="busy || staleReply || preview.compose.canOffer == null" @click="showReplyOffer = true">
                  {{ replyOffer ? "Review offer" : "Offer times" }}
                </v-btn>
              </div>
              <p v-if="!practice && preview.compose.canOffer == null" class="text-caption mb-2">
                This server does not support time offers in replies yet.
              </p>
              <v-textarea v-model="draft" :label="replyOffer ? 'Message above the times (optional)' : 'Your reply'" variant="outlined" rows="5"
                maxlength="10000" :disabled="busy" hide-details autofocus />
              <div v-if="replyOffer" class="mt-3">
                <div class="d-flex align-center ga-2 mb-2">
                  <strong>Included in your reply</strong>
                  <v-spacer />
                  <v-btn size="small" variant="text" :disabled="busy" @click="removeOffer">
                    Remove from reply
                  </v-btn>
                </div>
                <div class="offer-email-block rounded border pa-3 text-body-2" @click.prevent v-html="offerHtml"></div>
                <div class="text-caption mt-2">
                  Sending marks this conversation Waiting for parent. Removing this block or discarding the draft
                  leaves the form and any tentative holds active. Use Review offer to withdraw it.
                </div>
              </div>
              <v-select v-else v-model="afterSend" class="mt-4" label="After sending"
                :items="followUpOptions" :disabled="busy" density="compact" hide-details />
            </section>
            <v-alert v-if="sendError" type="warning" density="compact" class="mt-3">{{ sendError }}</v-alert>
            <v-alert v-if="sentNotice" :type="queueUpdated ? 'success' : 'warning'" class="mt-3" density="compact">
              {{ sentNotice }}
            </v-alert>
            <p v-if="preview.compose?.assigneeId && !owns(preview.compose)" class="text-caption mt-3">
              Another researcher is handling this reply.
            </p>
          </template>
          <v-progress-linear v-else indeterminate aria-label="Loading email preview" />
        </v-card-text>
        <v-card-actions v-if="composing">
          <v-btn :disabled="busy" @click="discardReply">Discard</v-btn>
          <v-spacer />
          <v-btn variant="flat" color="primary" prepend-icon="mdi-send" :loading="busy"
            :disabled="(!draft.trim() && !replyOffer) || staleReply || busy || showReplyOffer" @click="sendReply">{{practice ? "Send practice reply" : "Send reply"}}</v-btn>
        </v-card-actions>
        <v-card-actions v-else class="flex-wrap">
          <v-btn v-if="previewError" @click="previewEmail(previewBooking)">Retry</v-btn>
          <v-btn v-if="previewBooking.gmailUrl" size="small" variant="text" color="primary"
            prepend-icon="mdi-open-in-new" :href="previewBooking.gmailUrl" target="_blank" rel="noopener"
            :aria-label="`Open in Gmail · ${previewBooking.family || 'family'}`">Open in Gmail</v-btn>
          <v-spacer />
          <v-btn :disabled="busy" @click="closePreview">Close</v-btn>
          <v-btn v-if="canReply" color="primary" variant="tonal" prepend-icon="mdi-reply"
            :disabled="busy || staleReply" @click="startReply">
            {{ preview.compose.assigneeId ? "Reply" : "Claim & reply" }}
          </v-btn>
          <v-btn v-if="practice && preview && previewBooking.id===1 && !previewBooking.updatedAt" color="primary" @click="practiceAction(previewBooking,'offer')">{{previewBooking.hasOffer?'Offered times':'Offer times'}}</v-btn>
          <v-btn v-if="practice && preview && previewBooking.id===10 && !previewBooking.updatedAt" color="primary" @click="practiceAction(previewBooking,'defer')">Defer follow-up</v-btn>
          <v-btn
            v-if="preview && previewBooking.scheduleId"
            color="primary"
            variant="flat"
            :loading="busy"
            :disabled="staleReply"
            @click="openAppointment(previewBooking)"
            >Open appointment</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>
    <ScheduleTimeOfferDialog v-if="practiceOffer" :schedule="practiceOffer" @close="practiceOffer=null" @changed="load" @book="bookPractice" />
    <DeferredFollowUpDialog v-if="practice" :model-value="!!practiceDefer" :target="practiceDefer" @update:model-value="practiceDefer=null" @saved="load" />
    <ScheduleTimeOfferDialog v-if="showReplyOffer && preview?.compose" reply-mode
      :schedule="{ id: preview.compose.scheduleId }" @close="showReplyOffer = false"
      @changed="onOfferChanged" @insert="insertOffer" @edit-appointment="editForOffer" />
    <v-dialog v-model="open" max-width="850" height="80dvh" scrollable>
      <v-card>
        <v-toolbar density="compact" color="transparent">
          <v-toolbar-title>Family replies</v-toolbar-title>
          <GuideLink file="family-email-replies-guide.html" label="Guide" title="Family replies guide"
            variant="text" size="small" prepend-icon="mdi-help-circle-outline" />
          <v-btn
            icon="mdi-refresh"
            aria-label="Refresh replies"
            :loading="checking"
            :disabled="loading"
            @click="refreshReplies"
          />
          <v-btn
            icon="mdi-close"
            aria-label="Close family replies"
            @click="open = false"
          />
        </v-toolbar>
        <v-card-text>
          <v-alert v-if="error" type="error" density="compact" class="mb-3">{{
            error
          }}</v-alert>
          <v-alert v-if="syncWarning" type="warning" density="compact" class="mb-3">
            {{ syncWarning }} Check Gmail for recent replies.
          </v-alert>
          <v-alert
            v-if="pendingSends.length"
            type="warning"
            density="compact"
            class="mb-3"
          >
            <p class="mb-2">
              Gmail did not confirm
              {{ pendingSends.length === 1 ? "this email" : "these emails" }}. Look for
              {{ pendingSends.length === 1 ? "it" : "each one" }} in the lab's Sent mail
              before choosing. Choosing <strong>Not sent</strong> lets a reminder send
              again.
            </p>
            <div
              v-for="send in pendingSends"
              :key="send.id"
              class="d-flex flex-wrap align-center ga-2 mb-1"
            >
              <span class="text-body-2">
                {{ send.family || send.recipient }}
                <span v-if="send.appointmentTime">
                  · appointment {{ formatDate(send.appointmentTime) }}</span
                >
                · sent {{ formatDate(send.sentAt) }}
              </span>
              <v-spacer />
              <v-btn
                size="small"
                variant="tonal"
                :disabled="busy"
                @click="resolveSend(send, 'found')"
                >Found in Sent mail</v-btn
              >
              <v-btn
                size="small"
                variant="tonal"
                :disabled="busy"
                @click="resolveSend(send, 'not-sent')"
                >Not sent</v-btn
              >
            </div>
          </v-alert>
          <div class="d-flex align-center flex-wrap ga-3 mb-3">
            <v-btn-toggle v-model="view" mandatory density="compact" color="primary">
              <v-btn value="open">Open</v-btn>
              <v-btn value="other"
                >Delivery and automatic<span v-if="otherCount"
                  >&nbsp;({{ otherCount }})</span
                ></v-btn
              >
              <v-btn value="resolved">Resolved</v-btn>
            </v-btn-toggle>
            <span v-if="lastSync" class="text-caption"
              >Last synced {{ formatDate(lastSync) }}</span
            >
          </div>
          <v-progress-linear v-if="loading" indeterminate color="primary" />
          <v-expansion-panels v-if="view === 'open' && !offset && timeOffers.length" class="mb-3" variant="accordion">
            <v-expansion-panel>
              <v-expansion-panel-title>
                <v-icon start>mdi-calendar-clock</v-icon>
                Time offers · {{ timeOffers.length - respondedCount }} waiting for parent
                <v-chip v-if="respondedCount" color="success" size="small" class="ml-2">
                  {{ respondedCount }} form {{ respondedCount === 1 ? "response" : "responses" }}
                </v-chip>
              </v-expansion-panel-title>
              <v-expansion-panel-text>
                <div v-for="offer in timeOffers" :key="offer.scheduleId"
                  class="d-flex flex-wrap align-center ga-2 py-2 border-b">
                  <strong>{{ offer.family }}</strong> · Booking #{{ offer.scheduleId }}
                  <OfferResponseStatus :offer="offer" />
                  <span class="text-caption">Sent {{ formatDate(offer.sentAt) }}</span>
                  <span v-if="!offer.responded" class="text-caption">Expires {{ formatDate(offer.expiresAt) }}</span>
                  <v-spacer />
                  <v-btn size="small" variant="tonal" color="primary" :disabled="busy"
                    @click="openAppointment(offer)">Open appointment</v-btn>
                </div>
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
          <p v-if="!loading && !items.length && !error">{{ emptyText }}</p>
          <v-card v-for="item in items" :key="item.id" variant="outlined" class="mb-3">
            <v-card-text>
              <div class="d-flex flex-wrap align-center ga-2">
                <strong>{{
                  item.family ||
                  (item.ambiguous ? "Needs appointment match" : "Appointment unavailable")
                }}</strong>
                <v-chip size="small">{{ statuses[item.status] }}</v-chip>
                <v-chip v-if="item.kind !== 'parent'" size="small" color="warning">{{
                  item.kind === "bounce" ? "Delivery failure" : "Automatic reply"
                }}</v-chip>
                <v-chip v-if="item.followUp" size="small" color="info"
                  >Follow-up after resolved</v-chip
                >
              </div>
              <div
                v-if="item.scheduleId || item.ambiguous"
                class="d-flex flex-wrap align-center ga-3 mt-1 text-body-2"
              >
                <div
                  v-for="contact in familyContacts(item)"
                  :key="contact.label"
                  class="d-flex align-center ga-1"
                  style="max-width: 100%"
                  :class="{
                    'bg-amber-lighten-4 rounded px-2 font-weight-medium':
                      contact.isSender && hasDifferentSender(item),
                  }"
                >
                  <v-icon :icon="contact.icon" size="small" color="primary" />
                  <span style="overflow-wrap: anywhere; user-select: text">
                    {{ contact.display || contact.label + " not provided" }}
                  </span>
                  <v-btn
                    v-if="contact.value"
                    icon="mdi-content-copy"
                    variant="text"
                    size="x-small"
                    :title="'Copy ' + contact.label"
                    :aria-label="`Copy ${contact.label} for ${item.family}`"
                    @click="copyContact(contact)"
                  />
                </div>
              </div>
              <div
                v-if="hasDifferentSender(item)"
                class="d-flex flex-wrap align-center ga-2 mt-2 text-body-2"
              >
                <v-icon icon="mdi-alert-outline" color="warning" size="small" />
                <span style="overflow-wrap: anywhere">{{
                  item.savedEmail
                    ? "Different sender · Saved in DRDB: " + item.savedEmail
                    : "No email saved in DRDB"
                }}</span>
                <span v-if="emailUpdatesDisabled" class="text-caption"
                  >The real-Google demo uses a fixed family address.</span
                >
                <span v-else-if="item.senderEmail.length > 40" class="text-caption"
                  >This address exceeds DRDB’s 40-character limit.</span
                >
                <v-btn
                  :disabled="emailUpdatesDisabled || item.senderEmail.length > 40"
                  size="small"
                  variant="tonal"
                  color="primary"
                  prepend-icon="mdi-email-edit-outline"
                  @click="
                    emailChange = item;
                    emailChangeError = '';
                  "
                  >Update family email</v-btn
                >
              </div>
              <div class="text-body-2 mt-1">
                {{ formatDate(item.lastReplyAt) }}
                <span v-if="item.lastReplyAt !== item.receivedAt">
                  (first reply {{ formatDate(item.receivedAt) }})</span
                >
                <span v-if="item.scheduleId"> · Booking #{{ item.scheduleId }}</span>
                <span v-if="item.appointmentTime">
                  · {{ formatDate(item.appointmentTime) }}</span
                >
                <span v-if="item.assignee"> · {{ item.assignee }}</span>
                <span v-if="item.outcome">
                  ·
                  {{
                    outcomes.find((option) => option.value === item.outcome)?.title
                  }}</span
                >
              </div>
              <div class="d-flex flex-wrap ga-2 mt-3">
                <v-btn
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-email-outline"
                  :aria-label="`Preview email · ${item.family}`"
                  @click="previewEmail(item)"
                  >Preview</v-btn
                >
                <v-btn v-if="item.gmailUrl" size="small" variant="text" color="primary"
                  prepend-icon="mdi-open-in-new" :href="item.gmailUrl" target="_blank" rel="noopener"
                  :aria-label="`Open in Gmail · ${item.family || 'family'}`">Open in Gmail</v-btn>
                <v-btn
                  v-if="item.scheduleId"
                  size="small"
                  variant="tonal"
                  :disabled="busy"
                  @click="openAppointment(item)"
                >
                  Open appointment
                </v-btn>
                <template v-if="item.status !== 'resolved'">
                  <ReplyAssignmentActions :item="item" :members="members" :manager="isManager"
                    :owned="owns(item)" :busy="busy" @update="update" />
                  <v-btn
                    v-if="owns(item) && item.status !== 'waiting'"
                    size="small"
                    :disabled="busy"
                    @click="update(item, 'waiting')"
                    >Waiting for parent</v-btn
                  >
                </template>
              </div>
              <template v-if="owns(item) && item.status !== 'resolved'">
                <v-form
                  v-if="item.ambiguous"
                  class="d-flex align-center ga-2 mt-3"
                  @submit.prevent="update(item, 'link', { scheduleId: links[item.id] })"
                >
                  <v-autocomplete
                    v-model="links[item.id]"
                    :items="scheduleOptions"
                    item-title="title"
                    item-value="id"
                    label="Find the family's booking"
                    placeholder="Family name or email"
                    density="compact"
                    hide-details
                    no-filter
                    :loading="searching"
                    no-data-text="Type at least 2 letters of a name or email"
                    @update:search="searchSchedules"
                  />
                  <v-btn type="submit" :disabled="busy || !links[item.id]"
                    >Link booking</v-btn
                  >
                </v-form>
                <div class="d-flex align-center ga-2 mt-3">
                  <v-select
                    v-model="selectedOutcomes[item.id]"
                    :items="item.scheduleId ? outcomes : outcomes.slice(1)"
                    label="Outcome"
                    density="compact"
                    hide-details
                  />
                  <v-btn
                    color="primary"
                    :disabled="busy || !selectedOutcomes[item.id]"
                    @click="
                      update(item, 'resolved', {
                        outcome: selectedOutcomes[item.id],
                      })
                    "
                    >Resolve</v-btn
                  >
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
    <v-dialog
      :model-value="Boolean(emailChange)"
      max-width="500"
      :persistent="savingEmail"
      @update:model-value="
        (value) => {
          if (!value) emailChange = null;
        }
      "
    >
      <v-card v-if="emailChange" title="Update family email?">
        <v-card-text style="overflow-wrap: anywhere">
          <p class="mb-3">
            Confirm that {{ emailChange.family }} wants future family emails sent to this
            address. Another caregiver may have replied.
          </p>
          <div class="text-caption">Saved in DRDB</div>
          <div>{{ emailChange.savedEmail || "Not provided" }}</div>
          <div class="text-caption mt-3">New address from this reply</div>
          <strong>{{ emailChange.senderEmail }}</strong>
          <v-alert
            v-if="emailChangeError"
            type="warning"
            density="compact"
            class="mt-3"
            >{{ emailChangeError }}</v-alert
          >
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn :disabled="savingEmail" @click="emailChange = null">Cancel</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            :loading="savingEmail"
            @click="saveFamilyEmail"
            >Update email</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-snackbar v-model="showNotice" :timeout="2200">{{ noticeText }}</v-snackbar>
  </v-card>
</template>

<script setup>
import GuideLink from "@/components/GuideLink.vue";
import { computed, inject, nextTick, ref, watch } from "vue";
import DOMPurify from "dompurify";
import DeferredFollowUpDialog from "./DeferredFollowUpDialog.vue";
import ScheduleTimeOfferDialog from "./ScheduleTimeOfferDialog.vue";
import OfferResponseStatus from "./OfferResponseStatus.vue";
import ReplyAssignmentActions from "./ReplyAssignmentActions.vue";
import TablePager, { PAGE_ROWS } from "./TablePager.vue";
import { hasDifferentSender, splitReply } from "@/utils/familyReplyDisplay";
import { aiStatus, refreshAiStatus } from "@/utils/aiStatus";
import { startReplyChecks } from "@/utils/replyChecks";
import api from "@/services/api";
import { useMainStore } from "@/stores/mainStore";
import { refreshDeliveryFailures } from "@/utils/deliveryFailures";

const emailChange = ref(null);
const emailChangeError = ref("");
const savingEmail = ref(false);
const emailUpdatesDisabled = ref(false);

async function saveFamilyEmail() {
  const item = emailChange.value;
  if (!item || savingEmail.value) return;
  savingEmail.value = true;
  emailChangeError.value = "";
  try {
    const { familyId, scheduleId, senderEmail, savedEmail } = item;
    await api().patch(
      `family-email-replies/${item.id}/family-email`,
      { familyId, scheduleId, senderEmail, savedEmail },
      { params: { lab: store.lab } }
    );
    if (emailChange.value !== item) return;
    emailChange.value = null;
    noticeText.value = "Family email updated";
    showNotice.value = true;
    await load();
  } catch (failure) {
    if (emailChange.value === item)
      emailChangeError.value =
        failure.response?.data?.message || "Unable to update the family email.";
  } finally {
    savingEmail.value = false;
  }
}

const showNotice = ref(false);
const noticeText = ref("");

function familyContacts(item) {
  const email = item.senderEmail?.trim();
  const phone = item.phone?.trim();
  const cell = item.cellPhone?.trim();
  const format = (value) => value?.replace(/^(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
  const contacts = [
    {
      label: "Sender email",
      isSender: true,
      icon: "mdi-email-outline",
      value: email,
      display: email ? `From: ${email}` : "Sender unavailable",
    },
  ];
  if (!item.scheduleId) return contacts;
  if (phone || !cell)
    contacts.push({
      label: "Phone",
      icon: "mdi-phone-outline",
      value: phone,
      display: format(phone),
    });
  if (cell && cell !== phone)
    contacts.push({
      label: "Cell phone",
      icon: "mdi-cellphone",
      value: cell,
      display: format(cell),
    });
  return contacts;
}

async function copyContact(contact) {
  try {
    await navigator.clipboard.writeText(contact.value);
    noticeText.value = contact.label + " copied";
  } catch {
    noticeText.value = "Could not copy. Select the contact detail and copy it manually.";
  }
  showNotice.value = true;
}

const previewBooking = ref(null);
const preview = ref(null);
const replyParts = computed(() => {
  const kind = previewBooking.value?.kind;
  if (!preview.value?.text || preview.value.snippetOnly || (kind && kind !== "parent"))
    return null;
  return splitReply(preview.value.text);
});
const previewError = ref("");
const guidance = ref(null);
const guidanceError = ref("");
const summarizing = ref(false);
const staleReply = ref(false);
let previewRequest = 0;

const composing = ref(false);
const composer = ref(null);
const draft = ref("");
const afterSend = ref("in-progress");
const followUpOptions = [
  { title: "Keep in progress", value: "in-progress" },
  { title: "Waiting for parent", value: "waiting" },
  { title: "Resolve as answered", value: "answered" },
];
const sendError = ref("");
const sentNotice = ref("");
const queueUpdated = ref(false);
const canReply = computed(() => {
  const target = preview.value?.compose;
  return target && !sentNotice.value && (!target.assigneeId || owns(target));
});

const showReplyOffer = ref(false);
const resumeOffer = ref(false);

async function editForOffer() {
  showReplyOffer.value = false;
  await openAppointment(previewBooking.value, true);
}

const replyOffer = ref(null);
const offerHtml = computed(() => DOMPurify.sanitize(replyOffer.value?.replyHtml || "", {
  ALLOWED_TAGS: ["p", "strong", "ul", "li", "a"], ALLOWED_ATTR: ["href", "style"],
}));

function removeOffer() {
  replyOffer.value = null;
  sendError.value = "";
}

function onOfferChanged() {
  removeOffer();
  load();
}

async function insertOffer(offer) {
  if (offer.scheduleId !== preview.value?.compose?.scheduleId) return;
  replyOffer.value = offer;
  showReplyOffer.value = false;
  sendError.value = "";
  await nextTick();
  composer.value?.querySelector(".offer-email-block")?.scrollIntoView({ block: "nearest" });
}

function discardReply() {
  resumeOffer.value = false;
  showReplyOffer.value = false;
  removeOffer();
  composing.value = false;
  draft.value = "";
  sendError.value = "";
}

async function startReply() {
  if (!canReply.value || busy.value) return;
  const requestId = previewRequest;
  const target = preview.value.compose;
  if (!target.assigneeId) {
    const claimed = await update({ ...previewBooking.value, assigneeId: null }, "claim");
    if (requestId !== previewRequest) return;
    if (!claimed) {
      sendError.value = error.value || "Unable to claim this reply. Refresh the preview.";
      return;
    }
    target.assigneeId = store.userID;
  }
  sendError.value = "";
  afterSend.value = previewBooking.value.status === "waiting" ? "waiting" : "in-progress";
  composing.value = true;
  await nextTick();
  composer.value?.scrollIntoView({ block: "nearest" });
}

async function sendReply() {
  if (!canReply.value || busy.value || staleReply.value || showReplyOffer.value || (!draft.value.trim() && !replyOffer.value)) return;
  const requestId = previewRequest;
  const { compose, replyId } = preview.value;
  busy.value = true;
  sendError.value = "";
  try {
    const { data } = await api().post(`family-email-replies/${previewBooking.value.id}/reply`, {
      replyId, scheduleId: compose.scheduleId, recipient: compose.recipient,
      text: draft.value, afterSend: replyOffer.value ? "waiting" : afterSend.value,
      timeOfferId: replyOffer.value?.id,
    }, { params: { lab: store.lab }, timeout: 60000 });
    if (requestId !== previewRequest) return;
    if (!data?.sent) throw new Error("Unconfirmed send");
    discardReply();
    queueUpdated.value = data.updated;
    sentNotice.value = practice ? "Practice reply saved. No email was sent." : data.updated ? `Reply sent to ${compose.recipient}.`
      : "Reply sent. Check the current follow-up status before taking further action.";
    await load();
  } catch (failure) {
    if (requestId !== previewRequest) return;
    sendError.value = failure.response?.data?.message ||
      "Delivery is unconfirmed. Check Sent mail before trying again.";
  } finally {
    busy.value = false;
  }
}

async function summarize() {
  const requestId = previewRequest;
  if (summarizing.value || !preview.value?.aiProvider) return;
  summarizing.value = true;
  guidanceError.value = "";
  try {
    const { data } = await api().post(
      `family-email-replies/${previewBooking.value.id}/guidance`,
      {
        provider: preview.value.aiProvider,
        replyId: preview.value.replyId,
        scheduleId: previewBooking.value.scheduleId ?? null,
      },
      { params: { lab: store.lab }, timeout: 60000 }
    );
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
  discardReply();
  sentNotice.value = "";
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
  if (practice) practice.selectTask(booking.task);
  const requestId = previewRequest;
  previewBooking.value = booking;
  refreshAiStatus();
  try {
    const { data } = await api().get(`family-email-replies/${booking.id}/preview`, {
      params: { lab: store.lab },
    });
    if (requestId !== previewRequest) return;
    preview.value = data;
    if (data.aiProvider && data.aiProvider !== "groq") summarize();
  } catch (failure) {
    if (requestId === previewRequest)
      previewError.value =
        failure.response?.data?.message || "Unable to preview this email.";
  }
}

const props = defineProps({ appointmentOpen: Boolean });
const emit = defineEmits(["open-appointment"]);
const store = useMainStore();
// Only the isolated training app provides this capability. A store flag alone
// must never start the lab inbox or Gmail polling during practice.
const practice = inject("practiceInbox", null);
const practiceOffer = ref(null);
const practiceDefer = ref(null);
async function practiceAction(item, action) {
  if (busy.value) return;
  busy.value = true;
  try {
    const { data } = await api().get(`family-email-replies/${item.id}/schedule`);
    practice.selectTask(item.task);
    closePreview();
    if (action === "offer") practiceOffer.value = data;
    else practiceDefer.value = data;
  } catch {
    error.value = "Refresh Family replies to access this appointment.";
  } finally {
    busy.value = false;
  }
}
function bookPractice({schedule,start,offerId,slotId}) {
  practiceOffer.value = null;
  emit("open-appointment", {...schedule,offerBooking:{scheduleId:schedule.id,start,offerId,slotId}});
}
const enabled = ref(false);
const open = ref(false);
const loading = ref(false);
const checking = ref(false);
const checkFailed = ref(false);
let checks;
function refreshReplies() {
  return practice ? load() : checks?.refresh();
}
const busy = ref(false);
const searching = ref(false);
const error = ref("");
const items = ref([]);
const tableTab = ref("emails");
// Remember whether the tables are folded, so the section stays out of the way.
const tablesExpanded = ref(!!practice || localStorage.getItem("drdb.familyTablesExpanded") !== "false");
watch(tablesExpanded, (value) => !practice && localStorage.setItem("drdb.familyTablesExpanded", String(value)));
const bookings = ref([]);
const timeOffers = ref([]);
// Both tables show a fixed number of rows so the page layout does not jump.
const emailPage = ref(1);
const offerPage = ref(1);
const lastPage = (count) => Math.max(1, Math.ceil(count / PAGE_ROWS));
watch(() => bookings.value.length, (count) => { emailPage.value = Math.min(emailPage.value, lastPage(count)); });
watch(() => timeOffers.value.length, (count) => { offerPage.value = Math.min(offerPage.value, lastPage(count)); });
const respondedCount = computed(() => timeOffers.value.filter(offer => offer.responded).length);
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
const offerHeaders = [
  { title: "Family", key: "family" },
  { title: "Offer sent", key: "sentAt" },
  { title: "Form expires", key: "expiresAt" },
  { title: "Family response", key: "responded" },
  { title: "Actions", key: "actions", sortable: false },
];
const bookingHeaders = [
  { title: "Family", key: "family" },
  { title: "Appointment", key: "appointmentTime" },
  { title: "Latest parent reply", key: "lastReplyAt" },
  { title: "Status", key: "status" },
  { title: "Actions", key: "actions", sortable: false },
];
const statusColors = { new: "primary", "in-progress": "success", waiting: "warning" };
const statuses = {
  new: "New",
  "in-progress": "In progress",
  waiting: "Waiting for parent",
  resolved: "Resolved",
};
const outcomes = [
  { title: "Appointment updated", value: "appointment-updated" },
  { title: "Answered", value: "answered" },
  { title: "No action needed", value: "no-action" },
];
const emptyText = computed(
  () =>
    ({
      open: "No open replies.",
      other: "No delivery failures or automatic replies.",
      resolved: "No resolved replies.",
    }[view.value])
);
const lastSync = computed(() => mailboxes.value[0]?.lastSuccessAt);
const syncWarning = computed(() => {
  if (practice) return "";
  const current = mailboxes.value[0];
  if (current?.syncError) return current.syncError + ".";
  if (checkFailed.value)
    return "Could not refresh Gmail replies. DRDB will retry in five minutes.";
  if (!lastSync.value && checking.value) return "";
  if (!lastSync.value) return "Reply sync has yet to complete.";
  if (Date.now() - Date.parse(lastSync.value) > 15 * 60 * 1000)
    return "Reply sync is overdue.";
  return "";
});
const owns = (item) => Number(item.assigneeId) === Number(store.userID);
const isManager = computed(() => !practice && ["Admin", "PI", "Lab manager"].includes(store.role));
const formatDate = (value) => new Date(value).toLocaleString();

let request = 0;
async function load() {
  if (!store.lab || (store.trainingMode && !practice)) return;
  const token = ++request;
  const lab = store.lab;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await api().get("family-email-replies", {
      params: {
        lab,
        view: view.value,
        offset: offset.value,
        includeSenders: open.value,
      },
    });
    if (token !== request || lab !== store.lab) return;
    enabled.value = data.enabled;
    emailUpdatesDisabled.value = Boolean(data.emailUpdatesDisabled);
    items.value = data.items || [];
    bookings.value = data.bookings || [];
    timeOffers.value = data.timeOffers || [];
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
    const { data } = await api().get("family-email-replies/members", {
      params: { lab },
    });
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
      const { data } = await api().get("family-email-replies/schedules", {
        params: { lab, q: term.trim() },
      });
      if (token !== searchRequest || lab !== store.lab) return;
      scheduleOptions.value = data.map((row) => ({
        id: row.id,
        title: [
          row.family,
          row.studies.join(", "),
          row.status,
          row.appointmentTime ? formatDate(row.appointmentTime) : "No time set",
          `#${row.id}`,
        ]
          .filter(Boolean)
          .join(" · "),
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
    await api().patch(
      `family-email-replies/${item.id}`,
      { action, lastReplyAt: item.lastReplyAt, previousAssigneeId: item.assigneeId ?? null, ...values },
      { params: { lab } }
    );
    if (lab === store.lab) await load();
    return true;
  } catch (failure) {
    if (lab === store.lab)
      error.value = failure.response?.data?.message || "Unable to update the reply.";
  } finally {
    busy.value = false;
  }
}

async function resolveSend(send, action) {
  const lab = store.lab;
  busy.value = true;
  try {
    await api().post(
      `family-email-replies/sends/${send.id}`,
      { action },
      { params: { lab } }
    );
    if (lab === store.lab) await load();
  } catch (failure) {
    if (lab === store.lab)
      error.value = failure.response?.data?.message || "Unable to update the email.";
  } finally {
    busy.value = false;
  }
}

async function openAppointment(item, keepDraft = false) {
  const fromPreview = Boolean(previewBooking.value);
  const requestId = previewRequest;
  const lab = store.lab;
  busy.value = true;
  try {
    const targetId = item.id ?? `offers/${item.scheduleId}`;
    const { data } = await api().get(`family-email-replies/${targetId}/schedule`, {
      params: { lab },
    });
    if (lab !== store.lab || (fromPreview && requestId !== previewRequest)) return;
    if (fromPreview) {
      if (data.id !== item.scheduleId) {
        const target = keepDraft ? sendError : previewError;
        target.value = "The linked appointment changed. Refresh Family replies.";
        return;
      }
      if (keepDraft) resumeOffer.value = true;
      else closePreview();
    }
    // Keep the queue mounted under the appointment so its tab, scroll and edits survive.
    if (practice) practice.selectTask(item.task);
    emit("open-appointment", data);
  } catch (failure) {
    if (lab !== store.lab || (fromPreview && requestId !== previewRequest)) return;
    const target = keepDraft ? sendError : fromPreview ? previewError : error;
    target.value =
      failure.response?.data?.message || "Unable to open the linked appointment.";
  } finally {
    busy.value = false;
  }
}

function page(delta) {
  offset.value += delta;
  load();
}

watch(
  // Separate sources: a renewed token for the same session must not reset the queue.
  [() => store.lab, () => store.trainingMode, () => Boolean(store.token)],
  ([lab, training, token], _, onCleanup) => {
    request++;
    searchRequest++;
    clearTimeout(searchTimer);
    error.value = "";
    emailChange.value = null;
    items.value = [];
    tableTab.value = "emails";
    emailPage.value = 1;
    offerPage.value = 1;
    bookings.value = [];
    timeOffers.value = [];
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
    if (practice && training && lab) {
      const unsubscribe = practice.subscribe(() => load());
      onCleanup(() => { unsubscribe(); request++; });
      load();
      return;
    }
    if (!lab || training || !token) return;
    let current = true;
    onCleanup(() => {
      closePreview();
      current = false;
      request++;
      checks?.stop();
      checks = undefined;
    });
    checks = startReplyChecks(
      async () => {
        checking.value = true;
        // Show saved replies immediately and avoid Gmail requests for disabled labs.
        if (!enabled.value) await load();
        if (!current || !enabled.value) return true;
        const { data } = await api().post(
          "family-email-replies/check-replies",
          {},
          {
            params: { lab },
            timeout: 90000,
          }
        );
        return data.complete;
      },
      async (complete) => {
        checkFailed.value = !complete;
        if (enabled.value) await load();
        if (current) checking.value = false;
      }
    );
  },
  { immediate: true }
);
defineExpose({ reloadOffers: () => enabled.value && load() });
watch(open, (value) => {
  if (value) load();
});
watch(
  () => props.appointmentOpen,
  (visible) => {
    if (visible || !enabled.value) return;
    load();
    if (resumeOffer.value && composing.value) {
      resumeOffer.value = false;
      // Remount to read the saved booking status, even if the editor was cancelled.
      showReplyOffer.value = true;
    }
  }
);
watch(view, () => {
  offset.value = 0;
  if (open.value) load();
});
</script>

<style scoped>
.offer-email-block :deep(ul) {
  padding-inline-start: 1.5rem;
  margin-block: 0.75rem;
}
.offer-email-block :deep(p + p) {
  margin-top: 0.75rem;
}
.offer-email-block :deep(a) {
  color: rgb(var(--v-theme-primary));
}

/* Header plus PAGE_ROWS (5) uniform rows: a short last page keeps the table's height. */
.reply-table {
  --reply-row: 72px;
}
.reply-table :deep(.v-table__wrapper) {
  min-height: calc(40px + 5 * var(--reply-row));
}
.reply-table :deep(.v-data-table__tr > td) {
  height: var(--reply-row);
  padding-block: 0.625rem;
  vertical-align: middle;
}
.reply-actions {
  max-width: 27rem;
}
.reply-actions :deep(.v-btn) {
  letter-spacing: normal;
  text-transform: none;
  padding-inline: 0.5rem;
}

.family-message {
  border-inline-start: 4px solid rgb(var(--v-theme-success));
  background: rgba(var(--v-theme-success), 0.09);
}
</style>
