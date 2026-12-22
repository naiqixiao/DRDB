<template>
  <v-dialog :model-value="true" max-width="820" scrollable :persistent="busy"
    @update:model-value="!$event && close()">
    <v-card>
      <v-card-title class="d-flex align-center flex-wrap">
        <v-icon start color="primary">mdi-calendar-multiple</v-icon>
        Offer times
        <v-spacer />
        <GuideLink file="offer-times-guide.html" label="Guide" title="Offer times guide"
          variant="text" size="small" prepend-icon="mdi-help-circle-outline" />
        <PracticeCalendar :anchor="offer?.response?.slot?.startAt || rows[0]?.date" />
        <v-btn icon="mdi-close" variant="text" aria-label="Close" :disabled="busy" @click="close" />
      </v-card-title>
      <v-divider />

      <v-card-text v-if="loading" class="py-8 text-center">
        <v-progress-circular indeterminate color="primary" />
      </v-card-text>

      <v-card-text v-else>
        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">
          {{ error }}
          <template v-if="reconnect">
            <router-link to="/settings" @click="close">Open Settings</router-link> to reconnect Google.
          </template>
        </v-alert>

        <v-alert v-if="state.practice && !state.canOffer && !offer" type="info" variant="tonal">{{state.awaiting?"Waiting for the family response. Close this dialog and use Check for response.":"Use the visit named in the appointment scenario."}}</v-alert>
        <template v-else-if="replyMode && !state.canOffer">
          <v-alert v-if="!insertIntoEmail && state.scheduleStatus === 'Confirmed'" type="info" variant="tonal">
            <strong>This appointment is confirmed.</strong>
            <p class="mt-2">To offer alternatives, open the appointment, select
              <strong>Reschedule (need to follow-up)</strong> and save the change.
              Skip the separate email in the appointment editor if you plan to reply here.</p>
            <p class="mt-2">Your draft will stay open. Saving the change affects the current booking.</p>
          </v-alert>
          <p v-else-if="!error">Time offers are available for TBD, rescheduling or no-show appointments.
            This appointment is currently {{ state.scheduleStatus }}.</p>
        </template>

        <!-- Composer: reuses the normal email composer, preview and send flow. -->
        <template v-else-if="mode === 'composer' && offer">
          <p class="text-body-2 mb-3">
            Review the draft before sending. You can also use <strong>Copy reply</strong> to paste it into the
            family's original email thread.
          </p>
          <emailComponent ref="emailRef" hide-preview-button :dialog="mode === 'composer'" emailType="TimeOffer"
            :scheduleId="schedule.id" :appointments="draftAppointments" :familyInfo="schedule.Family || {}"
            :timeOffer="composerOffer" />
        </template>

        <!-- Saved offer -->
        <template v-else-if="mode === 'offer' && offer">
          <div class="d-flex align-center flex-wrap mb-3" style="gap: 8px">
            <v-chip :color="statusColor" size="small" variant="tonal" class="font-weight-bold">{{ statusLabel }}</v-chip>
            <span class="text-body-2">
              {{ offer.durationMinutes }} minutes ·
              {{ offer.online ? 'Online study' : (state.room ? state.room.name : 'Room') }} ·
              Respond by {{ formatTime(offer.expiresAt) }}
            </span>
          </div>

          <v-alert v-if="offer.response" :type="offer.response.slot ? 'success' : 'info'" variant="tonal"
            density="compact" class="mb-4">
            <div class="font-weight-bold">
              {{ offer.response.slot ? `The family chose ${offer.response.slot.label}` : 'None of the times worked' }}
            </div>
            <div v-if="offer.response.preferredText && offer.response.preferredText !== offer.response.familyNote" class="mt-1" style="white-space: pre-wrap">
              They suggested: {{ offer.response.preferredText }}
            </div>
            <div v-else-if="!offer.response.slot && !offer.response.preferredText">No alternative time was provided.</div>
            <div v-if="offer.response.familyNote" class="bg-surface rounded pa-3 my-2 border-s-lg border-primary">
              <div class="text-subtitle-2 font-weight-bold">Note from the family</div>
              <div class="text-body-2 mt-1" style="white-space: pre-wrap; overflow-wrap: anywhere">{{ offer.response.familyNote }}</div>
            </div>
            <div class="text-caption mt-1">Responded {{ formatTime(offer.response.respondedAt) }}.
              A response does not book anything until you confirm it.</div>
            <div v-if="offer.notification?.emailState === 'unassigned'" class="text-caption">
              No active recipient is available. DRDB will check again at the next poll.
            </div>
            <div v-if="offer.notification?.emailState === 'review'" class="text-caption">
              Check the lab’s Sent mail before following up. DRDB could not verify notification delivery.
            </div>
            <div v-if="offer.response.reactivated" class="text-caption">The schedule had been closed as stale and was
              reopened.</div>
            <div v-if="offer.response.reactivationBlocked" class="text-caption">The schedule had been closed as stale
              and could not be reopened: {{ offer.response.reactivationBlocked }}</div>
          </v-alert>

          <v-alert v-if="bookingState" :type="bookingState.state === 'full' || bookingState.state === 'skipped' ? 'success' : 'warning'"
            variant="tonal" density="compact" class="mb-4">
            {{ bookingMessage }}
            <ul v-if="bookingState.conflicts?.length" class="conflict-list">
              <li v-for="(conflict, i) in bookingState.conflicts" :key="i">
                <v-icon size="16" :color="conflictKinds[conflict.kind].color">{{ conflictKinds[conflict.kind].icon }}</v-icon>
                {{ conflictText(conflict) }}
              </li>
            </ul>
          </v-alert>

          <v-alert v-if="offer.status === 'active' && !offer.prefilled" type="warning" variant="tonal" density="compact" class="mb-4">
            DRDB could not prepare links with each time selected, so the email uses one form link. Families choose the
            time in the form.
          </v-alert>

          <p v-if="offer.formState === 'trashed'" class="text-body-2 mb-2">
            The Google Form was moved to Drive Trash. The offer history is still available here.
          </p>
          <v-table density="compact" class="mb-2">
            <thead>
              <tr><th>Offered time</th><th v-if="offer.links.length" class="text-right">Form link</th></tr>
            </thead>
            <tbody>
              <tr v-for="(link, index) in (offer.links.length ? offer.links : offer.slots)" :key="index">
                <td>{{ link.label }}</td>
                <td v-if="link.url" class="text-right">
                  <a :href="link.url" target="_blank" rel="noopener noreferrer">Open</a>
                </td>
              </tr>
            </tbody>
          </v-table>
          <a v-if="offer.editUrl" :href="offer.editUrl" target="_blank" rel="noopener noreferrer" class="text-body-2">
            Review the form in Google Forms</a>
          <p v-if="offer.editUrl && offer.formRemovalAt" class="text-caption">
            Scheduled for removal from Google Drive on {{ formatTime(offer.formRemovalAt) }}.
          </p>
          <div v-if="offer.holds && (offer.holds.count || offer.holds.error)" class="d-flex align-center flex-wrap mt-3" style="gap: 8px">
            <v-icon size="18" color="grey-darken-1">mdi-calendar-clock</v-icon>
            <span class="text-body-2">
              <template v-if="offer.holds.count">
                {{ offer.holds.count }} tentative {{ offer.holds.count === 1 ? 'hold' : 'holds' }} on the room calendar.
                <template v-if="offer.holds.state === 'release'">Removal pending.</template>
                <template v-else-if="offer.holds.expiresAt">Hold deadline: {{ formatTime(offer.holds.expiresAt) }}.</template>
                <template v-if="offer.status === 'active'">A reply or schedule rejection releases holds early.</template>
              </template>
              <span v-if="offer.holds.error" class="text-warning">{{ offer.holds.error }}</span>
            </span>
            <v-btn v-if="offer.holds.count && !offer.current" size="small" variant="text" color="primary"
              :loading="busy" @click="removeHolds">Remove holds</v-btn>
          </div>
          <p v-if="!offer.current" class="text-body-2 mt-3">This offer is closed. Create a new offer to send other times.</p>
        </template>

        <!-- Time picker -->
        <template v-else>
          <v-alert v-if="!state.formsReady" type="warning" variant="tonal" density="compact" class="mb-4">
            Offering times requires Google Forms access and Drive permission to remove old offer forms.
            <router-link to="/settings" @click="close">Reconnect Google in Settings</router-link> before offering
            times.
          </v-alert>
          <v-alert v-else-if="state.roomError" type="warning" variant="tonal" density="compact" class="mb-4">
            {{ state.roomError }}
          </v-alert>
          <v-alert v-if="replacing" type="info" variant="tonal" density="compact" class="mb-4">
            Creating a new offer closes the current form. Families who open the old links will see that it no longer
            accepts responses.
          </v-alert>
          <v-alert v-if="scheduleRejected" type="info" variant="tonal" density="compact" class="mb-4">
            This schedule was closed as stale. Saving the offer reopens it as TBD.
          </v-alert>

          <p class="text-body-2 mb-1">
            Offer up to three times in {{ state.timeZone }}.
            <span v-if="state.online">This is an online study, so room availability is not checked.</span>
            <span v-else-if="state.room">Availability is checked on <strong>{{ state.room.name }}</strong>.</span>
          </p>

          <v-select v-model="durationMinutes" :items="durationOptions" label="Appointment duration"
            variant="outlined" density="compact" style="max-width: 240px" class="mt-3"
            :disabled="busy" @update:model-value="scheduleCheck" />

          <div v-for="(row, index) in rows" :key="row.key" class="d-flex align-center flex-wrap offer-row" style="gap: 12px">
            <v-menu v-model="row.menu" :close-on-content-click="false" location="bottom start">
              <template #activator="{ props: menuProps }">
                <v-text-field v-model="row.date" :label="`Date ${index + 1}`" placeholder="YYYY-MM-DD"
                  variant="outlined" density="compact" hide-details style="max-width: 190px" :disabled="busy"
                  @update:model-value="scheduleCheck">
                  <template #append-inner>
                    <v-icon v-bind="menuProps" style="cursor: pointer">mdi-calendar</v-icon>
                  </template>
                </v-text-field>
              </template>
              <v-date-picker :model-value="pickerDate(row)" hide-header show-adjacent-months
                @update:model-value="pickDate(row, $event)" />
            </v-menu>
            <v-select v-model="row.hour" :items="hourOptions" label="Hour" variant="outlined" density="compact"
              hide-details style="max-width: 90px" :disabled="busy" @update:model-value="scheduleCheck" />
            <span class="time-colon">:</span>
            <v-select v-model="row.minute" :items="minuteOptions" label="Min" variant="outlined" density="compact"
              hide-details style="max-width: 90px" :disabled="busy" @update:model-value="scheduleCheck" />
            <v-chip v-if="rowProblem(row)" size="small" color="error" variant="tonal">{{ rowProblem(row) }}</v-chip>
            <v-chip v-else-if="row.checking" size="small" variant="tonal">Checking…</v-chip>
            <v-chip v-else-if="row.state" size="small" :color="rowChip(row).color" variant="tonal"
              :prepend-icon="rowChip(row).icon">{{ rowChip(row).label }}</v-chip>
            <v-spacer />
            <v-btn v-if="rows.length > 1" icon="mdi-close" variant="text" size="small" :disabled="busy"
              :aria-label="`Remove time ${index + 1}`" @click="removeRow(index)" />
            <ul v-if="row.state && !row.checking && row.conflicts.length" class="conflict-list">
              <li v-for="(conflict, i) in row.conflicts" :key="i">
                <v-icon size="16" :color="conflictKinds[conflict.kind].color">{{ conflictKinds[conflict.kind].icon }}</v-icon>
                {{ conflictText(conflict) }}
              </li>
            </ul>
          </div>
          <v-btn v-if="rows.length < 3" variant="text" color="primary" prepend-icon="mdi-plus" class="mt-2"
            :disabled="busy" @click="addRow">Add another time</v-btn>
        </template>
      </v-card-text>

      <v-divider />
      <div v-if="actionLogs.length" class="px-4 pt-2" role="status">
        <ScheduleActionLog :entries="actionLogs" />
      </div>
      <v-card-actions v-if="!loading" class="flex-wrap px-4">
        <template v-if="replyMode && !state.canOffer">
          <v-btn variant="text" @click="close">{{ insertIntoEmail ? 'Back to email' : 'Back to reply' }}</v-btn>
          <v-spacer />
          <v-btn v-if="!insertIntoEmail && state.scheduleStatus === 'Confirmed'" color="primary" variant="flat"
            @click="$emit('edit-appointment')">Open appointment</v-btn>
        </template>
        <template v-else-if="mode === 'composer'">
          <v-btn variant="text" :disabled="busy" @click="mode = 'offer'">Back</v-btn>
          <v-spacer />
          <v-btn variant="text" :disabled="busy" @click="copyReply">{{ copied ? 'Copied' : 'Copy reply' }}</v-btn>
          <v-btn variant="tonal" :disabled="busy" prepend-icon="mdi-eye-outline" @click="$refs.emailRef?.previewEmail()">Preview</v-btn>
          <v-btn color="primary" variant="flat" :loading="busy" :disabled="sent" prepend-icon="mdi-send"
            @click="send">{{ sent ? 'Sent' : 'Send email' }}</v-btn>
        </template>
        <template v-else-if="mode === 'offer'">
          <v-btn v-if="offer.current && !state.practice" variant="text" color="error" :disabled="busy" @click="withdraw">Withdraw</v-btn>
          <v-spacer />
          <template v-if="!replyMode && offer.current && offer.status === 'responded' && offer.response && offer.response.slot">
            <v-btn variant="text" :loading="checkingBooking" :disabled="busy" @click="checkBooking">Check room</v-btn>
            <v-btn color="primary" variant="flat" :loading="checkingBooking" :disabled="busy" @click="book">
              {{ bookingWarned ? 'Book anyway' : 'Book this time' }}</v-btn>
          </template>
          <v-btn v-if="state.canOffer" variant="text" :disabled="busy" @click="startReplace">
            {{ offer.current ? 'Replace offer' : 'New offer' }}</v-btn>
          <v-btn v-if="offer.status === 'active'" color="primary" variant="flat" :disabled="busy"
            @click="prepareDraft">{{ insertIntoEmail ? 'Insert into email' : replyMode ? 'Insert into reply' : 'Draft email' }}</v-btn>
        </template>
        <template v-else>
          <v-btn v-if="replacing" variant="text" :disabled="busy" @click="cancelReplace">Back</v-btn>
          <v-spacer />
          <v-btn color="primary" variant="flat" :loading="busy" :disabled="!canCreate" @click="createOffer(false)">
            {{ state.practice ? (state.emailReady?'Email practice offer':'Offer times') : replyMode ? 'Create form and insert' : 'Create form' }}</v-btn>
        </template>
      </v-card-actions>
    </v-card>

    <v-dialog v-model="confirmRoom" max-width="460">
      <v-card>
        <v-card-title>Room availability changed</v-card-title>
        <v-card-text>
          Some times are no longer fully available. Create the form with these times anyway?
          <template v-for="row in rows" :key="row.key">
            <div v-if="row.conflicts.length" class="mt-3">
              <strong>{{ rowLabel(row) }}</strong>
              <ul class="conflict-list">
                <li v-for="(conflict, i) in row.conflicts" :key="i">
                  <v-icon size="16" :color="conflictKinds[conflict.kind].color">{{ conflictKinds[conflict.kind].icon }}</v-icon>
                  {{ conflictText(conflict) }}
                </li>
              </ul>
            </div>
          </template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="confirmRoom = false">Review times</v-btn>
          <v-btn color="primary" variant="flat" @click="confirmRoom = false; createOffer(true)">Create anyway</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

  </v-dialog>
</template>

<script>
import GuideLink from "@/components/GuideLink.vue";
import moment from 'moment-timezone';
import scheduleService from '@/services/schedule';
import { selectionIsSaved } from '@/utils/scheduleEmailDrafts';
import offers from '@/services/scheduleOffers';
import { conflictRange } from '@/utils/conflictRange';
import PracticeCalendar from "@/training/PracticeCalendar.vue";
import ScheduleActionLog from './ScheduleActionLog.vue';
import emailComponent from '@/components/emailComponent.vue';

let rowKey = 0;
const newRow = () => ({ key: ++rowKey, date: '', hour: 9, minute: '00', menu: false, state: null, conflicts: [], checking: false });

export default {
  components: { GuideLink, PracticeCalendar, ScheduleActionLog, emailComponent },
  props: {
    schedule: { type: Object, required: true },
    replyMode: Boolean,
    insertIntoEmail: Boolean,
  },
  emits: ['close', 'book', 'changed', 'insert', 'edit-appointment'],
  data: () => ({
    loading: true,
    busy: false,
    error: '',
    reconnect: false,
    state: { timeZone: 'America/Toronto', formsReady: true, canOffer: false, offer: null },
    mode: 'editor',
    replacing: false,
    rows: [newRow()],
    pendingRequest: null,
    durationMinutes: 60,
    durationOptions: [30, 45, 60, 75, 90, 120, 150, 180].map((value) => ({ value, title: value === 60 ? '1 hour (default)' : `${value} minutes` })),
    hourOptions: Array.from({ length: 24 }, (_, i) => i),
    minuteOptions: ['00', '15', '30', '45'],
    availability: {
      full: { label: 'Fully available', color: 'success', icon: 'mdi-check-circle-outline' },
      partial: { label: 'Partially available', color: 'warning', icon: 'mdi-alert-outline' },
      unavailable: { label: 'Unavailable', color: 'error', icon: 'mdi-close-circle-outline' },
      unknown: { label: 'Availability unknown', color: 'grey', icon: 'mdi-help-circle-outline' },
      skipped: { label: 'Online study', color: 'primary', icon: 'mdi-laptop' },
    },
    conflictKinds: {
      appointment: { icon: 'mdi-calendar-check', color: 'error' },
      offer: { icon: 'mdi-account-clock-outline', color: 'warning' },
      calendar: { icon: 'mdi-calendar-blank-outline', color: 'grey-darken-1' },
    },
    checkTimer: null,
    checkSeq: 0,
    confirmRoom: false,
    actionLogs: [],
    copied: false,
    sent: false,
    draftAppointments: [],
    checkingBooking: false,
    bookingState: null,
    bookingWarned: false,
  }),
  computed: {
    offer() { return this.state.offer; },
    scheduleRejected() { return this.state.scheduleStatus === 'Rejected'; },
    statusLabel() {
      return {
        active: 'Waiting for the family', responded: 'Family responded', expired: 'Expired', replaced: 'Replaced',
        withdrawn: 'Withdrawn', closed: 'Closed',
      }[this.offer?.status] || this.offer?.status;
    },
    statusColor() {
      return { active: 'primary', responded: 'success', expired: 'warning' }[this.offer?.status] || 'grey';
    },
    composerOffer() {
      return this.offer && {
        id: this.offer.id, replyHtml: this.offer.replyHtml, links: this.offer.links, expiresAt: this.offer.expiresAt, timeZone: this.offer.timeZone, prefilled: this.offer.prefilled,
      };
    },
    canCreate() {
      return !this.busy && this.state.formsReady && this.state.canOffer && !this.state.roomError &&
        this.rows.every((row) => this.slotValue(row) && !this.rowProblem(row));
    },
    bookingMessage() {
      const s = this.bookingState;
      if (!s) return '';
      const room = s.room ? s.room.name : 'the room';
      return {
        full: `${room} is free for ${s.slot.label}.`,
        partial: `${room} is only partly free for ${s.slot.label}. Check the calendar before booking, or offer new times.`,
        unavailable: `${room} is booked for ${s.slot.label}. Offer new times instead.`,
        unknown: `DRDB could not check ${room}. Check the calendar before booking.`,
        skipped: 'Online study: no room check needed.',
      }[s.state];
    },
  },
  async mounted() {
    await this.load();
  },
  beforeUnmount() {
    clearTimeout(this.checkTimer);
  },
  methods: {
    addLog(action, success, message = '') {
      this.actionLogs.unshift({ action, success, message, time: new Date().toLocaleTimeString() });
    },
    async load() {
      this.loading = true;
      this.error = '';
      try {
        const { data } = await offers.get(this.schedule.id);
        this.state = data;
        this.mode = data.offer ? 'offer' : 'editor';
        if (data.practice && !data.offer) {
          this.rows = data.initial.map(value => ({ ...newRow(), date: value.slice(0, 10), hour: Number(value.slice(11, 13)), minute: value.slice(14) }));
          this.scheduleCheck();
        }
        if (data.offer?.status === 'responded') this.$emit('changed', this.state.scheduleStatus);
      } catch (error) {
        this.showError(error, 'Could not load the offer.');
      } finally {
        this.loading = false;
      }
    },
    close() {
      if (!this.busy) this.$emit('close');
    },
    showError(error, fallback) {
      const data = error.response?.data || {};
      this.error = data.message || fallback;
      this.reconnect = data.code === 'RECONNECT_GOOGLE';
    },
    formatTime(value) {
      return value ? moment(value).tz(this.state.timeZone).format('MMM D, YYYY [at] h:mm A z') : '';
    },
    pickerDate(row) {
      return row.date && moment(row.date, 'YYYY-MM-DD', true).isValid() ? new Date(`${row.date}T12:00:00`) : null;
    },
    pickDate(row, date) {
      if (!date) return;
      const d = new Date(date);
      row.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      row.menu = false;
      this.scheduleCheck();
    },
    slotValue(row) {
      if (!moment(row.date, 'YYYY-MM-DD', true).isValid() || row.hour === null || row.minute === null) return null;
      return `${row.date}T${String(row.hour).padStart(2, '0')}:${row.minute}`;
    },
    rowProblem(row) {
      if (!row.date) return '';
      const value = this.slotValue(row);
      if (!value) return 'Enter a date as YYYY-MM-DD';
      if (!moment.tz(value, 'YYYY-MM-DDTHH:mm', this.state.timeZone).isAfter()) return 'In the past';
      if (this.rows.filter((other) => this.slotValue(other) === value).length > 1) return 'Duplicate time';
      return '';
    },
    addRow() {
      this.rows.push(newRow());
    },
    removeRow(index) {
      this.rows.splice(index, 1);
      this.scheduleCheck();
    },
    scheduleCheck() {
      clearTimeout(this.checkTimer);
      this.checkSeq++;
      this.rows.forEach((row) => { row.state = null; row.conflicts = []; row.checking = false; });
      this.checkTimer = setTimeout(() => this.checkAvailability(), 500);
    },
    async checkAvailability() {
      const ready = this.rows.filter((row) => this.slotValue(row) && !this.rowProblem(row));
      if (!ready.length || this.state.roomError || !this.state.formsReady) return;
      const seq = ++this.checkSeq;
      ready.forEach((row) => { row.checking = true; });
      try {
        const { data } = await offers.availability(this.schedule.id, ready.map((row) => this.slotValue(row)), this.durationMinutes);
        if (seq !== this.checkSeq) return;
        this.applyAvailability(data.slots);
      } catch (error) {
        if (seq !== this.checkSeq) return;
        ready.forEach((row) => { row.state = 'unknown'; });
        if (error.response?.data?.code === 'RECONNECT_GOOGLE') this.showError(error);
      } finally {
        if (seq === this.checkSeq) ready.forEach((row) => { row.checking = false; });
      }
    },
    applyAvailability(slots = []) {
      const byInput = Object.fromEntries(slots.map((slot) => [slot.input, slot]));
      this.rows.forEach((row) => {
        const result = byInput[this.slotValue(row)];
        if (!result) return;
        row.state = result.state;
        row.conflicts = result.conflicts || [];
      });
    },
    rowChip(row) {
      // The room calendar is free, but the time is already offered to another family.
      if (row.state === 'full' && row.conflicts.some((conflict) => conflict.kind === 'offer')) {
        return { label: 'Free, but offered to another family', color: 'warning', icon: 'mdi-account-clock-outline' };
      }
      return this.availability[row.state];
    },
    rowLabel(row) {
      const value = this.slotValue(row);
      return value ? moment.tz(value, 'YYYY-MM-DDTHH:mm', this.state.timeZone).format('ddd, MMM D [at] h:mm A') : '';
    },
    conflictText(conflict) {
      const zone = this.state.timeZone;
      const range = conflictRange(conflict, zone);
      const studies = conflict.studies?.length ? conflict.studies.join(', ') : '';
      if (conflict.kind === 'appointment') {
        return `Booked study appointment${studies ? `: ${studies}` : ''}, ${range}`;
      }
      if (conflict.kind === 'offer') {
        return conflict.status === 'chosen'
          ? `Chosen by another family${studies ? ` (${studies})` : ''}, ${range}; not booked yet`
          : `Offered to another family${studies ? ` (${studies})` : ''}, ${range}; reply due ${moment(conflict.expiresAt).tz(zone).format('MMM D')}`;
      }
      return `Other event on the room calendar, ${range}`;
    },
    startReplace() {
      this.replacing = Boolean(this.offer?.current);
      this.rows = [newRow()];
      this.durationMinutes = this.offer?.durationMinutes || 60;
      this.error = '';
      this.mode = 'editor';
    },
    cancelReplace() {
      this.replacing = false;
      this.mode = 'offer';
    },
    async createOffer(acceptRoomWarnings) {
      if (this.busy) return;
      this.busy = true;
      this.error = '';
      try {
        const payload = {
          ...(this.state.practice ? {practiceEmail:this.state.emailReady} : {}),
          previousId: this.offer?.id,
          previousStatus: this.offer?.status,
          slots: this.rows.map((row) => this.slotValue(row)),
          durationMinutes: this.durationMinutes,
          replace: this.replacing,
          acceptRoomWarnings,
        };
        const key = JSON.stringify(payload);
        if (this.pendingRequest?.key !== key) {
          const bytes = crypto.getRandomValues(new Uint8Array(16));
          this.pendingRequest = { key, id: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') };
        }
        const { data } = await offers.create(this.schedule.id, { ...payload, requestId: this.pendingRequest.id });
        this.pendingRequest = null;
        this.state = data;
        this.replacing = false;
        this.sent = false;
        this.actionLogs = [];
        this.addLog(data.practice ? (data.awaiting?'Practice offer sent':'Simulated family response') : 'Create Google Form', true);
        if (data.offer?.holds?.error) this.error = data.offer.holds.error;
        const holds = data.offer?.holds;
        if (holds?.state === 'placing') this.addLog('Calendar placement interrupted', false);
        else if (holds?.count || holds?.error) this.addLog('Create tentative calendar events', !holds.error, holds.error);
        this.mode = data.awaiting ? 'editor' : !this.replyMode && data.offer?.status === 'active' ? 'composer' : 'offer';
        this.$emit('changed', this.state.scheduleStatus);
        if (this.replyMode && data.offer?.status === 'active' && !holds?.error && holds?.state !== 'placing')
          this.insertOffer();
      } catch (error) {
        const data = error.response?.data || {};
        if (error.response && error.response.status < 504) this.pendingRequest = null;
        if (data.code === 'ROOM_CHANGED') {
          this.applyAvailability(data.availability);
          this.confirmRoom = true;
        } else if (data.code === 'ACTIVE_OFFER') {
          await this.load();
          this.error = data.message;
        } else {
          this.addLog('Create Google Form', false, data.message);
          this.showError(error, error.code === 'ECONNABORTED'
            ? 'Google took too long. Reopen this schedule to check whether the offer was saved.'
            : 'Could not create the offer.');
        }
      } finally {
        this.busy = false;
      }
    },
    replyText() {
      const links = this.offer.links;
      const times = links.slice(0, -1).map((link) => (this.offer.prefilled ? `${link.label}\n${link.url}` : link.label)).join('\n\n');
      const none = links[links.length - 1];
      return (this.offer.prefilled
        ? 'Click the time that works best for you. The form opens with that time selected; please press Submit to send it to us.'
        : 'Here are some times that could work for your visit:') + '\n\n' + times +
        (this.offer.prefilled
          ? '\n\nIf none of these times work, open this link and tell us which days and times suit you:\n' + none.url
          : '\n\nPlease choose a time in this form and press Submit. If none of these times work, choose "None of these times work" and tell us what suits you:\n' + none.url) +
        `\n\nPlease respond by ${this.formatTime(this.offer.expiresAt)}. We will confirm your appointment separately.`;
    },
    insertOffer() {
      if (!this.offer.replyHtml) {
        this.error = 'This form cannot be inserted. Refresh the offer and check the server version.';
        return;
      }
      this.$emit('insert', this.offer);
    },
    async prepareDraft() {
      if (!this.replyMode) {
        this.busy = true;
        const source = this.schedule;
        try {
          const rows = await scheduleService.emailAppointments(source.id, source.Appointments || []);
          if (source !== this.schedule) return;
          if (!selectionIsSaved(source.id, rows)) {
            this.error = 'Reopen the schedule to reload its saved appointments before emailing.';
            return;
          }
          this.draftAppointments = rows;
          this.mode = 'composer';
        } finally {
          this.busy = false;
        }
        return;
      }
      this.busy = true;
      try {
        if (await this.verifyDraft()) this.insertOffer();
      } finally {
        this.busy = false;
      }
    },
    async verifyDraft() {
      try {
        const { data } = await offers.get(this.schedule.id);
        const current = data.offer;
        if (current?.id === this.offer.id && current.current && current.status === 'active' &&
            current.formState === 'open' && Date.parse(current.expiresAt) > Date.now() &&
            current.slots.every(slot => Date.parse(slot.startAt) > Date.now())) return true;
        this.error = 'This offer changed or a time has passed. Reopen the schedule to review it.';
      } catch (error) {
        this.showError(error, 'Could not verify this offer. Please try again.');
      }
      return false;
    },
    async copyReply() {
      if (!await this.verifyDraft()) return;
      try {
        await navigator.clipboard.writeText(this.replyText());
        this.copied = true;
        setTimeout(() => { this.copied = false; }, 2000);
      } catch {
        this.error = 'Copying failed. Select the text in the draft and copy it manually.';
      }
    },
    async send() {
      if (this.busy) return;
      this.busy = true;
      try {
        if (!await this.verifyDraft()) return;
        this.sent = Boolean(await this.$refs.emailRef?.sendEmail());
        this.addLog('Send Email', this.sent);
      } catch (error) {
        this.addLog('Send Email', false);
        this.showError(error, 'Could not send the email.');
      } finally {
        this.busy = false;
      }
    },
    async withdraw() {
      if (this.busy) return;
      this.busy = true;
      this.error = '';
      try {
        await offers.withdraw(this.offer.id);
        this.addLog('Withdraw offer', true);
        await this.load();
        this.$emit('changed', this.state.scheduleStatus);
      } catch (error) {
        this.addLog('Withdraw offer', false);
        this.showError(error, 'Could not withdraw the offer.');
      } finally {
        this.busy = false;
      }
    },
    async removeHolds() {
      if (this.busy) return;
      this.busy = true;
      this.error = '';
      try {
        await offers.decideHolds(this.state.offer.scheduleId, true);
        await this.load();
        this.addLog('Remove tentative calendar events', this.offer?.holds?.state !== 'release');
      } catch (error) {
        this.addLog('Remove tentative calendar events', false);
        this.showError(error, 'Could not remove the calendar holds.');
      } finally {
        this.busy = false;
      }
    },
    async checkBooking() {
      this.checkingBooking = true;
      try {
        const { data } = await offers.bookingCheck(this.offer.id);
        this.bookingState = data;
        return data;
      } catch (error) {
        this.showError(error, 'Could not check the room.');
        return null;
      } finally {
        this.checkingBooking = false;
      }
    },
    async book() {
      // Recheck the room before staff book the chosen time; warn if it was taken.
      if (!this.bookingWarned) {
        const check = await this.checkBooking();
        if (!check) return;
        if (!['full', 'skipped'].includes(check.state)) {
          this.bookingWarned = true;
          return;
        }
      }
      const slot = this.offer.response.slot;
      const start = moment(slot.startAt).tz(this.offer.timeZone).format('YYYY-MM-DDTHH:mm');
      this.$emit('book', { schedule: this.schedule, start, offerId: this.offer.id, slotId: slot.id });
    },
  },
};
</script>

<style scoped>
.offer-row {
  padding-block: 8px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.conflict-list {
  flex-basis: 100%;
  list-style: none;
  padding: 0;
  margin: 4px 0 0;
  font-size: 0.8125rem;
}
.conflict-list li {
  display: flex;
  align-items: center;
  gap: 6px;
  line-height: 1.6;
}
.time-colon {
  font-size: 1.2rem;
  font-weight: 600;
  opacity: 0.5;
  margin: 0 -4px;
}
</style>
