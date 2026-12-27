<template>
  <v-dialog persistent :model-value="dialog" @update:model-value="onDialogClose" transition="dialog-bottom-transition" max-width="1200px" content-class="schedule-dialog-overlay">
    <v-card class="ds-card pb-2" variant="flat">
      <v-stepper v-model="stepperPage" elevation="0">
        <v-stepper-header>
          <v-stepper-item title="Schedule a visit" value="1" editable :complete="stepperPage > 1"></v-stepper-item>
          <v-divider></v-divider>
          <v-stepper-item title="Email" value="2" :editable="step2Editable" :complete="stepperPage > 2"></v-stepper-item>
          <v-divider></v-divider>
          <v-stepper-item title="Next Contact" value="3" :editable="step3Editable" :complete="stepperPage > 3"></v-stepper-item>
        </v-stepper-header>

        <v-stepper-window>
          <!-- Step 1, choose appointment time, studies, experimenters, and leave a note. -->
          <v-stepper-window-item value="1">
            <v-card elevation="0" class="dialog-step-card">
              <v-card-title class="d-flex justify-space-between align-center">
                Create / Update Study Schedule
                <v-spacer/>
                <PracticeCalendar :anchor="currentSchedule?.offerBooking?.start || currentSchedule?.AppointmentTime" />
                <v-btn icon="mdi-close" variant="text" @click="close"></v-btn>
              </v-card-title>

              <v-container class="pa-0 dialog-step-body">
                <v-card-text class="pa-2">
                  <!-- Section 1: Schedule Date & Time (collapsible) -->
                  <div class="section-header" @click="section1Open = !section1Open">
                    <v-icon size="18" class="mr-2" color="primary">mdi-clock-outline</v-icon>
                    <span class="text-caption font-weight-bold text-uppercase">Study Date & Time</span>
                    <v-chip v-if="!section1Open && $refs.dateTimePickerComp?.studyDateTimeValue" size="small" variant="tonal" color="primary" class="ml-3">
                      {{ $refs.dateTimePickerComp.studyDateTimeValue }}
                    </v-chip>
                    <v-spacer></v-spacer>
                    <v-icon size="18">{{ section1Open ? 'mdi-chevron-up' : 'mdi-chevron-down' }}</v-icon>
                  </div>
                  <v-expand-transition>
                    <div v-show="section1Open" class="section-body">
                      <dateTimePicker 
                        ref="dateTimePickerComp" 
                        :dateTimePickerDisable="dateTimePickerDisable"
                        :appointmentTime="currentSchedule?.offerBooking?.start || currentSchedule?.AppointmentTime"
                        @readyToCreateSchedule="readyToCreateSchedule" 
                      />
                    </div>
                  </v-expand-transition>

                  <v-divider class="my-1"></v-divider>

                  <!-- Section 2: Appointment Details (collapsible) -->
                  <div class="section-header" @click="section2Open = !section2Open">
                    <v-icon size="18" class="mr-2" color="primary">mdi-clipboard-list-outline</v-icon>
                    <span class="text-caption font-weight-bold text-uppercase">Appointment Details</span>
                    <v-spacer></v-spacer>
                    <v-icon size="18">{{ section2Open ? 'mdi-chevron-up' : 'mdi-chevron-down' }}</v-icon>
                  </div>
                  <v-expand-transition>
                    <div v-show="section2Open" class="section-body">
                      <appointmentDetails 
                        ref="appointmentDetailsRef" 
                        :Appointments="currentSchedule?.Appointments"
                        :Children="currentFamily?.Children"
                        :family="currentFamily"
                        :scheduleType="scheduleType"
                        :parentResponse="parentResponse"
                        :showAdditionalAppointments="hasRecruitableChildrenFlag"
                        @dateTimePickerDisableUpdate="dateTimePickerDisableUpdate"
                        @newAppointment="addAppointment" 
                        @deleteCurrentAppointment="deleteCurrentAppointment"
                        @readyToCreateSchedule="readyToCreateSchedule"
                        @hasRecruitableChildren="hasRecruitableChildrenFlag = $event"
                      />
                    </div>
                  </v-expand-transition>

                  <v-divider class="my-1"></v-divider>

                  <!-- Section 3: Notes (collapsible) -->
                  <div class="section-header" @click="section3Open = !section3Open">
                    <v-icon size="18" class="mr-2" color="primary">mdi-note-text-outline</v-icon>
                    <span class="text-caption font-weight-bold text-uppercase">Notes</span>
                    <v-chip v-if="!section3Open && Note" size="x-small" variant="tonal" color="grey" class="ml-2">has note</v-chip>
                    <v-spacer></v-spacer>
                    <v-icon size="18">{{ section3Open ? 'mdi-chevron-up' : 'mdi-chevron-down' }}</v-icon>
                  </div>
                  <v-expand-transition>
                    <div v-show="section3Open" class="section-body">
                      <v-textarea 
                        variant="outlined" 
                        class="conv-textarea" 
                        label="" 
                        no-resize 
                        rows="2"
                        hide-details 
                        v-model="Note"
                        placeholder="Add notes for this schedule..."
                        density="compact"
                      ></v-textarea>
                    </div>
                  </v-expand-transition>
                </v-card-text>
              </v-container>

              <v-alert v-if="scheduleError" type="error" variant="tonal" density="compact" class="mx-4 mb-2">
                {{ scheduleError }}
              </v-alert>
              <v-alert v-if="calendarSyncFailed" type="warning" variant="tonal" density="compact" class="mx-4 mb-2">
                The schedule was saved. Use Update Schedule to retry the calendar sync.
              </v-alert>

              <!-- action buttons -->
              <v-card-actions class="px-4 py-2 d-flex align-center">
                <ScheduleActionLog :entries="actionLogs" />
                <v-spacer></v-spacer>
                <div class="d-flex align-center" style="gap: 12px; flex-shrink: 0">
                  <v-btn 
                    variant="tonal"
                    color="primary"
                    @click="createSchedule" 
                    :disabled="!scheduleEnable"
                    :loading="loadingStatus"
                  >
                    <v-icon start v-show="scheduleButtonIconShow">mdi-checkbox-marked-circle-outline</v-icon>
                    {{ scheduleButtonText }}
                  </v-btn>
                  <v-btn variant="elevated" color="primary" @click="step12" :disabled="disableStep12">Next</v-btn>
                </div>
              </v-card-actions>
            </v-card>
          </v-stepper-window-item>

          <!-- Step 2 -->
          <v-stepper-window-item value="2">
            <v-card elevation="0" class="dialog-step-card">
              <!-- Header toolbar -->
              <div class="d-flex align-center px-4 pt-3 pb-1" style="gap: 12px;">
                <v-icon size="20" color="primary">mdi-email-edit-outline</v-icon>
                <span class="text-subtitle-2 font-weight-bold" style="color: rgb(var(--v-theme-primary))">Compose Email</span>
                <v-spacer></v-spacer>
                <template v-if="rescheduleId && offerEmail && Number(activeDraftKey) === Number(rescheduleId)">
                  <v-btn variant="tonal" color="primary" prepend-icon="mdi-calendar-multiple"
                    :disabled="loadingStatus || emailButtonIconShow" @click="offerPicker = true">
                    {{ rescheduleOffer ? 'Review offer' : 'Offer times' }}
                  </v-btn>
                  <v-btn v-if="rescheduleOffer && !emailButtonIconShow" variant="text" :disabled="loadingStatus"
                    @click="rescheduleOffer = null">Remove from email</v-btn>
                </template>
                <v-select
                  v-show="emailSelectionShow" 
                  hide-details 
                  variant="outlined" 
                  density="compact" 
                  :items="emailOptions" 
                  v-model="emailType"
                  label="Email template"
                  @update:model-value="emailTypeChange($event)"
                  style="max-width: 280px;"
                ></v-select>
                <v-btn icon="mdi-close" variant="text" size="small" @click="close"></v-btn>
              </div>

              <!-- Email component -->
              <v-card-text class="pt-2 pb-2 dialog-step-body">
                <v-alert v-if="activeOffer && !emailButtonIconShow" type="info" density="compact"
                  variant="tonal" class="mb-2">
                  The offered times are included below. Removing them from the email leaves the form and
                  tentative holds active. To cancel them, select Review offer and then Withdraw.
                </v-alert>
                <div v-if="showTextToggle" class="mb-2 d-flex align-center flex-wrap" style="gap: 8px;">
                  <span class="text-caption font-weight-bold">Message</span>
                  <v-btn-toggle v-model="activeChannel" :disabled="loadingStatus || !!draftSent[activeDraftKey]" mandatory density="compact" variant="outlined" color="primary">
                    <v-btn value="email" aria-label="Send by email">Email</v-btn>
                    <v-btn value="text" aria-label="Send by text">Text</v-btn>
                    <v-btn value="whatsapp" aria-label="Send by WhatsApp">WhatsApp</v-btn>
                  </v-btn-toggle>
                </div>
                <!-- One draft per schedule: each keeps its own recipients, body, offer, subject and send result. -->
                <div v-if="emailDrafts.length > 1" class="mb-2">
                  <div class="text-caption mb-1">
                    This save changed {{ emailDrafts.length }} schedules. Each one has its own email; send them one at a time.
                  </div>
                  <v-chip-group v-model="activeDraftKey" :disabled="loadingStatus" mandatory selected-class="text-primary">
                    <v-chip v-for="draft in emailDrafts" :key="draft.key" :value="draft.key" variant="tonal" size="small">
                      <v-icon v-if="draftSent[draft.key]" start size="16">mdi-check-circle</v-icon>
                      {{ draft.label }}
                    </v-chip>
                  </v-chip-group>
                </div>
                <v-alert v-if="!activeDraft?.scheduleId" type="error" variant="tonal" density="compact" class="mb-2">
                  These appointments are not linked to a saved schedule yet. Close and reopen the schedule, then try again.
                </v-alert>
                <emailComponent
                  v-for="draft in emailDrafts"
                  v-show="draft.key === activeDraftKey && !isMessageChannel"
                  :key="draft.key"
                  ref="emailComponentRef"
                  hide-preview-button
                  :dialog="emailDialog"
                  :emailType="draft.key === activeDraftKey ? emailType : draftTypes[draft.key]"
                  :scheduleId="draft.scheduleId"
                  :timeOffer="draft.scheduleId && Number(draft.scheduleId) === Number(rescheduleId) ? rescheduleOffer : null"
                  :appointments="draft.appointments"
                  :appointmentTime="studyDateTime"
                  :familyInfo="currentFamily"
                  :reengagement="reengagementFollowUp"
                />
                <textComponent
                  v-for="draft in emailDrafts"
                  v-show="draft.key === activeDraftKey && isTextChannel"
                  :key="'text-' + draft.key"
                  ref="textComponentRef"
                  :dialog="emailDialog"
                  :emailType="draft.key === activeDraftKey ? emailType : draftTypes[draft.key]"
                  :scheduleId="draft.scheduleId"
                  :appointments="draft.appointments"
                  @ready="onTextReady"
                />
                <textComponent
                  v-for="draft in emailDrafts"
                  v-show="draft.key === activeDraftKey && isWhatsAppChannel"
                  :key="'whatsapp-' + draft.key"
                  ref="whatsappComponentRef"
                  :dialog="emailDialog"
                  :emailType="draft.key === activeDraftKey ? emailType : draftTypes[draft.key]"
                  :scheduleId="draft.scheduleId"
                  :appointments="draft.appointments"
                  channel="whatsapp"
                  @ready="onWhatsAppReady"
                />
              </v-card-text>

              <!-- Action bar -->
              <v-card-actions class="px-4 py-2 d-flex align-center">
                <ScheduleActionLog :entries="actionLogs" />
                <v-spacer></v-spacer>
                <div class="d-flex align-center flex-wrap" style="gap: 12px; flex-shrink: 0">
                  <v-tooltip location="top">
                    <template v-slot:activator="{ props }">
                      <div v-bind="props">
                        <v-checkbox 
                          label="Skip Email" 
                          class="ma-0 pa-0"
                          :model-value="skipConfirmationEmailStatus" 
                          @update:model-value="skipConfirmationEmail"
                          density="compact"
                          hide-details
                        ></v-checkbox>
                      </div>
                    </template>
                    <span>Check this box to skip emailing to parents.</span>
                  </v-tooltip>
                  <v-btn v-if="!isMessageChannel" variant="tonal" prepend-icon="mdi-eye-outline" :loading="emailQuickPreviewLoading"
                    :disabled="loadingStatus || !activeDraft?.scheduleId" @click="previewScheduleEmail">Preview</v-btn>
                  <v-btn
                    variant="tonal"
                    color="primary"
                    @click="isTextChannel ? sendText() : isWhatsAppChannel ? sendWhatsApp() : sendEmail()"
                    :disabled="loadingStatus || !activeDraft?.scheduleId || !!draftSent[activeDraftKey] || (isMessageChannel && !!draftUncertain[activeDraftKey]) || (isTextChannel && !textReady.canSend) || (isWhatsAppChannel && !whatsappReady.canSend)"
                    :loading="loadingStatus"
                    prepend-icon="mdi-send"
                  >
                    <v-icon start v-show="emailButtonIconShow">mdi-checkbox-marked-circle-outline</v-icon>
                    {{ isTextChannel ? (emailButtonIconShow ? 'Text sent!' : 'Send text') : isWhatsAppChannel ? (emailButtonIconShow ? 'WhatsApp sent!' : 'Send WhatsApp') : emailButtonText }}
                  </v-btn>
                  <v-btn variant="elevated" color="primary" @click="step23" :disabled="disableStep23 && !skipConfirmationEmailStatus">
                    {{ step23ButtonText }}
                  </v-btn>
                </div>
              </v-card-actions>
            </v-card>
          </v-stepper-window-item>

          <!-- Step 3 -->
          <v-stepper-window-item value="3">
            <v-card elevation="0" class="dialog-step-card">
              <!-- Header toolbar (matches Step 2 pattern) -->
              <div class="d-flex align-center px-4 pt-3 pb-1" style="gap: 12px;">
                <v-icon size="20" color="primary">mdi-calendar-clock-outline</v-icon>
                <span class="text-subtitle-2 font-weight-bold" style="color: rgb(var(--v-theme-primary))">Next Contact</span>
                <v-chip v-if="contactDate" size="small" variant="tonal" color="primary" class="ml-1">
                  {{ contactDate }}
                </v-chip>
                <v-spacer></v-spacer>
                <v-btn icon="mdi-close" variant="text" size="small" @click="close"></v-btn>
              </div>

              <v-container class="pa-0 dialog-step-body">
                <v-card-text class="pa-2">
                  <!-- Instructional hint -->
                  <div class="text-caption text-muted px-1 mb-2" style="line-height: 1.4">
                    Set up the next contact date. This family can be contacted after this date.
                  </div>

                  <!-- Section 1: Contact Date (collapsible) -->
                  <div class="section-header" @click="step3Section1Open = !step3Section1Open">
                    <v-icon size="18" class="mr-2" color="primary">mdi-calendar-edit</v-icon>
                    <span class="text-caption font-weight-bold text-uppercase">Contact Date</span>
                    <v-chip v-if="!step3Section1Open && contactDate" size="small" variant="tonal" color="primary" class="ml-3">
                      {{ contactDate }}
                    </v-chip>
                    <v-chip v-if="!step3Section1Open && daysLate" size="x-small" variant="tonal" color="grey" class="ml-2">
                      {{ daysLate }}
                    </v-chip>
                    <v-spacer></v-spacer>
                    <v-icon size="18">{{ step3Section1Open ? 'mdi-chevron-up' : 'mdi-chevron-down' }}</v-icon>
                  </div>
                  <v-expand-transition>
                    <div v-show="step3Section1Open" class="section-body">
                      <div class="d-flex flex-wrap align-center" style="gap: 16px">
                        <v-text-field 
                          variant="outlined" 
                          density="compact" 
                          ref="contactDateRef" 
                          label="Date (YYYY-MM-DD)"
                          style="max-width: 250px" 
                          v-model="contactDate" 
                          :rules="$rules.dob" 
                          hide-details
                          prepend-inner-icon="mdi-calendar" 
                          @click:prepend-inner="datePicker = true"
                          @click="datePicker = true"
                        ></v-text-field>
                        <v-chip v-if="daysLate" variant="tonal" color="primary" size="small">
                          <v-icon start size="16">mdi-clock-outline</v-icon>
                          {{ daysLate }}
                        </v-chip>
                      </div>
                    </div>
                  </v-expand-transition>

                  <v-divider class="my-1"></v-divider>

                  <!-- Section 2: Note (collapsible) -->
                  <div class="section-header" @click="step3Section2Open = !step3Section2Open">
                    <v-icon size="18" class="mr-2" color="primary">mdi-note-text-outline</v-icon>
                    <span class="text-caption font-weight-bold text-uppercase">Note for Future Contact</span>
                    <v-chip v-if="!step3Section2Open && nextContactNote" size="x-small" variant="tonal" color="grey" class="ml-2">has note</v-chip>
                    <v-spacer></v-spacer>
                    <v-icon size="18">{{ step3Section2Open ? 'mdi-chevron-up' : 'mdi-chevron-down' }}</v-icon>
                  </div>
                  <v-expand-transition>
                    <div v-show="step3Section2Open" class="section-body">
                      <v-textarea 
                        variant="outlined" 
                        class="conv-textarea" 
                        label="" 
                        no-resize 
                        rows="3"
                        hide-details 
                        v-model="nextContactNote"
                        placeholder="Add notes for the next contact..."
                        density="compact"
                      ></v-textarea>
                    </div>
                  </v-expand-transition>
                </v-card-text>
              </v-container>

              <!-- Action bar (same pattern as Steps 1 & 2) -->
              <v-card-actions class="px-4 py-2 d-flex align-center">
                <ScheduleActionLog :entries="actionLogs" />
                <v-spacer></v-spacer>
                <div class="d-flex align-center" style="gap: 12px; flex-shrink: 0">
                  <v-btn variant="elevated" color="primary" @click="finalizeSchedule">Complete</v-btn>
                </div>
              </v-card-actions>
            </v-card>
          </v-stepper-window-item>
        </v-stepper-window>

      </v-stepper>

      <ScheduleTimeOfferDialog v-if="offerPicker && rescheduleId" :schedule="{ id: rescheduleId }"
        reply-mode insert-into-email @close="offerPicker = false" @changed="rescheduleOffer = null"
        @insert="insertRescheduleOffer" />

      <v-dialog v-model="datePicker" max-width="360px">
        <v-card variant="outlined">
          <v-date-picker 
            v-model="contactDateObj" 
            show-current 
            @update:model-value="datePick"
          ></v-date-picker>
        </v-card>
      </v-dialog>

      <!-- Cancel Confirmation -->
      <v-dialog v-model="confirmCancelDialog" max-width="400px" persistent>
        <v-card>
          <v-card-title class="text-h6">Cancel schedule?</v-card-title>
          <v-card-text>
            You have created a schedule but haven't finished the rest of the steps. Do you want to delete the created schedule and Google Calendar event(s)?
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn color="grey" variant="text" @click="confirmCancelDialog = false">No, continue steps</v-btn>
            <v-btn color="error" variant="text" @click="cancelSchedule">Yes, cancel & delete</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <!-- Update Confirmation -->
      <v-dialog v-model="confirmUpdateDialog" max-width="400px" persistent>
        <v-card>
          <v-card-title class="text-h6">Update existing schedule?</v-card-title>
          <v-card-text>
            You have already created a schedule. Do you want to update it with the new time and information? This will update the existing Google Calendar event(s).
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn color="grey" variant="text" @click="confirmUpdateDialog = false">Cancel</v-btn>
            <v-btn color="primary" variant="text" @click="proceedUpdateSchedule">Yes, update</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

    </v-card>
  </v-dialog>
</template>

<script>
import { deliverDraft, groupDrafts, selectionIsSaved } from "@/utils/scheduleEmailDrafts";
import dateTimePicker from '@/components/dateTimePicker.vue';
import appointmentDetails from '@/components/appointmentDetails.vue';
import ScheduleTimeOfferDialog from './ScheduleTimeOfferDialog.vue';
import ScheduleActionLog from './ScheduleActionLog.vue';
import emailComponent from '@/components/emailComponent.vue';
import textComponent from '@/components/textComponent.vue';
import moment from "moment";

import family from "@/services/family";
import schedule from "@/services/schedule";
import scheduleOffers from "@/services/scheduleOffers";
import PracticeCalendar from "@/training/PracticeCalendar.vue";
import calendar from "@/services/calendar";
import appointment from "@/services/appointment";
import studyService from "@/services/study";
import sms from "@/services/sms";

import { useMainStore } from "@/stores/mainStore";

// Schedule statuses whose follow-up email can offer new times (server: scheduleTimeOfferRules).
const OFFER_STATUSES = ["Rescheduling", "No Show"];
// Types the server can send as a text (BOOKING_TYPES in server/api/services/sms/send.js).
const TEXT_TYPES = ["Confirmation", "ScheduleUpdate", "Reminder", "Reschedule", "cancelledReminder", "noShowReminder"];

export default {
  setup() {
    const store = useMainStore();
    return { store };
  },
  name: "scheduleDialog",
  components: {
    PracticeCalendar,
    ScheduleActionLog,
    ScheduleTimeOfferDialog,
    dateTimePicker,
    appointmentDetails,
    emailComponent,
    textComponent,
  },
  props: {
    dialog: Boolean,
    currentSchedule: Object,
    currentFamily: Object,
    scheduleType: String,
    parentResponse: String,
    dialogType: String,
    // Booking a follow-up from Revisit families: send the re-engagement
    // Follow-up email instead of the first-contact Introduction.
    reengagementFollowUp: Boolean,
  },
  emits: ["close-dialog", "newAppointment", "deleteCurrentAppointment", "newSchedule", "updatedSchedule", "completedSchedule"],
  data: () => ({
    studyDateTime: null,
    dateTimePickerDisable: true,
    stepperPage: "1",
    contactDate: null,
    contactDateObj: null,
    datePicker: false,
    scheduleEnable: false,
    Note: "",
    nextContactNote: "",
    emailDialog: false,
    rescheduleId: null,
    rescheduleOffer: null,
    offerPicker: false,
    emailAppointments: [],
    disableStep12: true,
    disableStep23: true,
    skipEmail: false,
    emailSelectionShow: false,
    emailUpdate: false,
    emailBody: "",
    emailSubject: "",
    skipConfirmationEmailStatus: false,
    emailQuickPreviewLoading: false,
    emailType: "",
    emailOptions: ['Confirmation', 'ScheduleUpdate', 'Reminder', 'Follow-up', 'ThankYou'],
    contactType: "",
    loadingStatus: false,
    scheduleButtonIconShow: false,
    scheduleButtonText: "Create appointment",
    activeDraftKey: null,
    draftTypes: {},
    draftSent: {},
    draftChannels: {},
    draftUncertain: {},
    textReady: { canSend: false, sending: false, uncertain: false, sent: false },
    whatsappReady: { canSend: false, sending: false, uncertain: false, sent: false },
    step23ButtonText: "Next",
    createdScheduleInSession: null,
    isFinalized: false,
    confirmCancelDialog: false,
    confirmUpdateDialog: false,
    actionLogs: [],
    scheduleError: "",
    calendarSyncFailed: false,
    section1Open: true,
    section2Open: true,
    section3Open: false,
    hasRecruitableChildrenFlag: false,
    step3Section1Open: true,
    step3Section2Open: true,
  }),
  methods: {
    addLog(action, success, message) {
      this.actionLogs.unshift({
        action,
        success,
        message,
        time: new Date().toLocaleTimeString(),
      });
    },

    deleteCurrentAppointment(index) {
      this.$emit("deleteCurrentAppointment", index);
    },
    dateTimePickerDisableUpdate(val) {
      this.dateTimePickerDisable = val;
    },
    datePick(val) {
      if (val) {
        this.contactDate = moment(val).format("YYYY-MM-DD");
      }
      this.datePicker = false;
    },
    addAppointment(app) { 
      this.$emit("newAppointment", app);
    },
    readyToCreateSchedule() {
      const appointmentReady = this.$refs.appointmentDetailsRef?.appointmentDetailReady;
      const dateTimeReady = this.$refs.dateTimePickerComp?.studyDateTimeReady;
      // When the date picker is disabled (Cancel, No Show, Reschedule), date/time is not required
      const dateTimeOk = dateTimeReady || this.dateTimePickerDisable;

      if (appointmentReady && dateTimeOk) {
        this.scheduleEnable = true;
      } else {
        this.scheduleEnable = false;
      }

      if (this.createdScheduleInSession) {
        this.scheduleButtonText = "Update Schedule Event";
      } else {
        this.scheduleButtonText = (this.scheduleType === 'create') ? "Create Schedule" : "Update Schedule";
      }
    },

    async createSchedule() {
      if (this.createdScheduleInSession) {
        this.confirmUpdateDialog = true;
        return;
      }

      this.loadingStatus = true;
      this.scheduleError = "";
      this.calendarSyncFailed = false;
      this.disableStep12 = true;
      try {
        const newAppointments = this.$refs.appointmentDetailsRef.generateAppointments();
        this.studyDateTime = this.$refs.dateTimePickerComp.studyDateTime();

        let newSchedule = {};
        let updatedSchedule = {};

        if (newAppointments.newAppointments.length > 0) {
          newSchedule = await this.newSchedule(newAppointments.newAppointments);
          this.createdScheduleInSession = newSchedule;
          this.scheduleButtonText = "Update Schedule";
          this.$emit("newSchedule", newSchedule);
        }

        if (newAppointments.updatedAppointments.length > 0) {
          updatedSchedule = await this.updateSchedule(newAppointments.updatedAppointments, this.currentSchedule);
          this.scheduleButtonText = "Update Schedule";
          this.$emit("updatedSchedule", updatedSchedule);
        }

        if (newAppointments.completedAppointments.length > 0) {
          await schedule.complete({
            id: newAppointments.completedAppointments[0].FK_Schedule,
            FK_Family: newAppointments.completedAppointments[0].FK_Family,
            Completed: 1
          });
          this.$emit("completedSchedule", {
            id: newAppointments.completedAppointments[0].FK_Schedule,
            FK_Family: newAppointments.completedAppointments[0].FK_Family,
            Completed: 1
          });
        }

        if (newAppointments.deletedAppointments.length > 0) {
          for (const app of newAppointments.deletedAppointments) {
            await appointment.delete({ id: app });
          }
        }

        this.scheduleButtonIconShow = true;
        // Rescheduling and No Show emails can include offered times.
        const savedReschedule = [updatedSchedule, newSchedule].find(row => OFFER_STATUSES.includes(row.Status));
        this.rescheduleId = savedReschedule?.id ?? null;
        this.rescheduleOffer = null;

        const statusArray = ['Confirmed', 'Left a message', 'Interested', 'Update appointment time', 'Reschedule (need to follow-up)', 'No Show', 'Cancelled'];
        const [created, updated] = await Promise.all([
          newAppointments.newAppointments.length ? schedule.emailAppointments(newSchedule.id, newAppointments.newAppointments) : [],
          newAppointments.updatedAppointments.length ? schedule.emailAppointments(updatedSchedule.id, newAppointments.updatedAppointments) : [],
        ]);
        this.emailAppointments = created.concat(updated).filter(app => {
          return statusArray.includes(app.status);
        });

        if (this.emailAppointments.length === 0) {
          this.skipEmail = true;
        }

        if (newAppointments.completedAppointments.length > 0) {
          this.contactType = "Completed";
        }

        if (newAppointments.newAppointments.length > 0) {
          switch (newSchedule.Status) {
            case 'Confirmed':
              this.contactType = "nextStudy";
              break;
            case "TBD":
              this.contactType = "followUP";
              break;
            case 'Rejected':
              this.contactType = "rejectAndFutureStudy";
              break;
          }
        }

        if (newAppointments.updatedAppointments.length > 0) {
          switch (updatedSchedule.Status) {
            case 'Confirmed':
              this.contactType = "nextStudy";
              break;
            case "Rescheduling":
              this.contactType = "followUP";
              break;
            case 'Cancelled':
              this.contactType = "followUpforCancelledAppointment";
              break;
            case 'No Show':
              this.contactType = "followUpforNoShow";
              break;
            case 'Rejected':
              this.contactType = "rejectAndFutureStudy";
              break;
          }
        }

        this.disableStep12 = false;
      } catch (error) {
        this.scheduleError = this.saveErrorMessage(error);
      } finally {
        this.loadingStatus = false;
      }
    },

    async proceedUpdateSchedule() {
      this.confirmUpdateDialog = false;
      this.loadingStatus = true;
      this.scheduleError = "";
      this.calendarSyncFailed = false;
      try {
        const newAppointments = this.$refs.appointmentDetailsRef.generateAppointments();
        this.studyDateTime = this.$refs.dateTimePickerComp.studyDateTime();

        if (newAppointments.newAppointments.length > 0) {
          // Map created schedule IDs to the new appointments so it executes as an update
          const updatedAppointmentsList = newAppointments.newAppointments.map((app, index) => {
            if (this.createdScheduleInSession.Appointments && this.createdScheduleInSession.Appointments[index]) {
              app.id = this.createdScheduleInSession.Appointments[index].id;
              app.calendarEventId = this.createdScheduleInSession.Appointments[index].calendarEventId;
              app.eventURL = this.createdScheduleInSession.Appointments[index].eventURL;
            }
            app.FK_Schedule = this.createdScheduleInSession.id;
            return app;
          });
          
          const updatedSchedule = await this.updateSchedule(updatedAppointmentsList, this.createdScheduleInSession);
          this.createdScheduleInSession = updatedSchedule;
          this.$emit("updatedSchedule", updatedSchedule);
          // An offer belongs to one Rescheduling/No Show schedule; drop it if the status changed.
          this.rescheduleId = OFFER_STATUSES.includes(updatedSchedule.Status) ? updatedSchedule.id : null;
          if (!this.rescheduleId) this.rescheduleOffer = null;
        }

        this.scheduleButtonIconShow = true;
        this.disableStep12 = false;
      } catch (error) {
        this.scheduleError = this.saveErrorMessage(error);
        this.disableStep12 = true;
      } finally {
        this.loadingStatus = false;
      }
    },

    saveErrorMessage(error) {
      if (error.bookingCancelled) return "Booking cancelled. Choose another time or check the room calendar.";
      return error.response?.data?.error?.message || error.response?.data?.message ||
        "Could not save the schedule. Reload it before trying again.";
    },

    prepareExperimenters(appointments) {
      for (const app of appointments) {
        app.Experimenters = (app.PrimaryExperimenter || []).filter(exp => exp?.id).map(exp => exp.id);
        app.Experimenters_2nd = (app.SecondaryExperimenter || []).filter(exp => exp?.id).map(exp => exp.id);
      }
    },

    async syncScheduleCalendar(savedSchedule) {
      for (const app of savedSchedule.Appointments) {
        if (!app.calendarEventId && savedSchedule.Status !== "Confirmed") continue;
        try {
          const { data } = await calendar.syncAppointment(app.id, {
            summary: savedSchedule.summary,
            description: savedSchedule.description,
            location: savedSchedule.location,
            attendees: app.attendees,
          });
          if (!data) continue;
          app.calendarEventId = data.eventId;
          app.eventURL = data.eventURL;
          if (data.practice) this.addLog("Practice calendar", true, data.message);
          else this.addLog("Sync Google Calendar", true, "Calendar event synced.");
        } catch (error) {
          this.calendarSyncFailed = true;
          this.addLog("Sync Google Calendar", false, this.saveErrorMessage(error));
        }
      }
    },

    async newSchedule(newAppointments) {
      let statusValues = [...new Set(newAppointments.map(appointment => appointment.status))];
      let status = "";

      switch (statusValues[0]) {
        case 'Update appointment time':
          status = 'Confirmed';
          break;
        case "Left a message":
        case "Interested":
          status = "TBD";
          break;
        case 'Reschedule (need to follow-up)':
          status = 'Rescheduling';
          break;
        default:
          status = statusValues[0];
          break;
      }

      let newSchedule = {
        AppointmentTime: this.studyDateTime,
        offerBooking: status === 'Confirmed' && this.currentSchedule?.offerBooking && this.studyDateTime === this.currentSchedule.offerBooking.start
          ? this.currentSchedule.offerBooking : undefined,
        Status: status,
        FK_Family: this.currentSchedule.FK_Family,
        Note: this.Note,
        summary: status.toUpperCase() + " - " + this.calendarSummary(newAppointments),
        Appointments: newAppointments,
        ScheduledBy: this.store.userID,
        location: this.store.location,
        description: this.calendarDescription(newAppointments, this.Note),
        Reminded: 0
      };

      this.prepareExperimenters(newSchedule.Appointments);
      const createdScheduleData = await this.createScheduleBackend(newSchedule);

      // Merge backend-assigned IDs back into the rich appointment objects
      // (createScheduleBackend returns only bare DB columns; newSchedule has Study/Child/Experimenters)
      newSchedule.id = createdScheduleData.id;
      newSchedule.createdAt = createdScheduleData.createdAt;
      newSchedule.updatedAt = createdScheduleData.updatedAt;
      newSchedule.Completed = createdScheduleData.Completed || 0;
      if (createdScheduleData.Appointments) {
        newSchedule.Appointments.forEach((app, index) => {
          if (createdScheduleData.Appointments[index]) {
            app.id = createdScheduleData.Appointments[index].id;
            app.FK_Schedule = createdScheduleData.id;
          }
        });
      }
      delete newSchedule.offerBooking;
      await this.syncScheduleCalendar(newSchedule);
      return newSchedule;
    },

    async updateSchedule(updateAppointments, targetSchedule = null) {
      const scheduleRef = targetSchedule || this.currentSchedule;
      let statusValues = [...new Set(updateAppointments.map(appointment => appointment.status))];
      let status = "";

      switch (statusValues[0]) {
        case 'Update appointment time':
          status = 'Confirmed';
          break;
        case 'Reschedule (need to follow-up)':
          status = 'Rescheduling';
          break;
        default:
          status = statusValues[0];
          break;
      }

      let updatedSchedule = {
        id: scheduleRef.id,
        AppointmentTime: this.studyDateTime,
        offerBooking: status === 'Confirmed' && scheduleRef.offerBooking && this.studyDateTime === scheduleRef.offerBooking.start
          ? scheduleRef.offerBooking : undefined,
        Status: status,
        FK_Family: scheduleRef.FK_Family,
        Note: this.Note,
        summary: status.toUpperCase() + " - " + this.calendarSummary(updateAppointments),
        Appointments: updateAppointments,
        ScheduledBy: this.store.userID,
        location: this.store.location,
        description: this.calendarDescription(updateAppointments, this.Note),
        Reminded: 0,
      };

      this.prepareExperimenters(updatedSchedule.Appointments);
      const saved = await this.updateScheduleBackend(updatedSchedule);
      for (const app of updatedSchedule.Appointments) {
        const stored = app.id
          ? saved.Appointments?.find(row => Number(row.id) === Number(app.id))
          : saved.Appointments?.find(row => Number(row.FK_Child) === Number(app.FK_Child) &&
              Number(row.FK_Study) === Number(app.FK_Study));
        if (stored) {
          app.id = stored.id;
          app.FK_Schedule = saved.id;
          app.calendarEventId = stored.calendarEventId;
          app.eventURL = stored.eventURL;
        }
      }
      delete updatedSchedule.offerBooking;
      await this.syncScheduleCalendar(updatedSchedule);
      if (status === 'Confirmed') await this.askAboutOfferHolds(scheduleRef.id);
      return { ...updatedSchedule, DeferredUntil: saved.DeferredUntil, DeferredNote: saved.DeferredNote };
    },

    // Times offered by Google Form leave tentative holds on the room calendar.
    // Once the appointment is booked, staff decide whether to remove them.
    async askAboutOfferHolds(scheduleId) {
      try {
        const { data } = await scheduleOffers.holds(scheduleId);
        if (!data.count) return;
        const times = data.offers.flatMap((offer) => offer.slots.map((slot) => `• ${slot.label}`)).join('\n');
        const remove = window.confirm(`This family still has ${data.count} tentative ${data.count === 1 ? 'hold' : 'holds'} ` +
          `on the room calendar from offered times:\n\n${times}\n\nRemove them now? Choose Cancel to keep them until 48 hours after the offer was created.`);
        await scheduleOffers.decideHolds(scheduleId, remove);
        this.addLog("Offered-time calendar holds", true, remove ? "Tentative holds removed." : "Tentative holds kept.");
      } catch (error) {
        // The booking is saved; the holds can still be removed from the Offer times dialog.
        this.addLog("Offered-time calendar holds", false, this.saveErrorMessage(error));
      }
    },

    async recheckOffer(booking) {
      if (!booking) return;
      const { data } = await scheduleOffers.bookingCheck(booking.offerId);
      if (data.slot.id !== booking.slotId) throw new Error("Offer changed");
      if (!["full", "skipped"].includes(data.state) &&
          !window.confirm("The room is busy or its availability is unknown. Book this appointment anyway?")) {
        throw Object.assign(new Error(), { bookingCancelled: true });
      }
    },

    async createScheduleBackend(newSchedule) {
      await this.recheckOffer(newSchedule.offerBooking);
      const createdSchedule = await schedule.create(newSchedule);
      return createdSchedule.data;
    },

    async updateScheduleBackend(updatedSchedule) {
      await this.recheckOffer(updatedSchedule.offerBooking);
      const rs = await schedule.update(updatedSchedule);
      return rs.data;
    },

    calendarSummary(Appointments) {
      let studyNames = Appointments.map((app) => {
        return app.Study.StudyName + "(" + app.Child.FK_Family + app.Child.IdWithinFamily + ")";
      });
      studyNames = Array.from(new Set(studyNames));
      return studyNames.join(" + ");
    },

    calendarDescription(Appointments, Note) {
      let description = "<b>Note: </b>" + Note + "<br>";
      Appointments.forEach((app) => {
        description += "<br>==================" +
          "<br><b>" + app.Study.StudyName + "</b><br>" +
          "<b>E1: </b>" + app.E1 + "<br>" +
          "<b>E2: </b>" + app.E2 + "<br>";

        if (app.Study.StudyType === "Online" && app.PrimaryExperimenter[0] && app.PrimaryExperimenter[0].ZoomLink) {
          description += "<b>zoom link: </b>" + app.PrimaryExperimenter[0].ZoomLink;
        }
      });
      return description;
    },

    emailTypeChange(newVal) {
      if (this.activeDraftKey !== null) this.draftTypes = { ...this.draftTypes, [this.activeDraftKey]: newVal };
      switch (newVal) {
        case "Reminder":
        case "ThankYou":
          this.step23ButtonText = "Complete";
          break;
        case "Follow-up":
          this.step23ButtonText = "Next";
          this.contactDate = moment().tz(this.store.timeZone).startOf("day").add(2, "days").format("YYYY-MM-DD");
          this.nextContactNote = "Sent a follow-up email on " + moment().tz(this.store.timeZone).startOf("day").format("YYYY-MM-DD") + ", follow up in 2 days to confirm the participation.";
          break;
      }
    },

    resetVariables() {
      this.studyDateTime = null;
      this.dateTimePickerDisable = true;
      this.stepperPage = "1";
      this.emailUpdate = false;
      this.emailBody = "";
      this.emailSubject = "";
      this.disableStep12 = true;
      this.disableStep23 = true;
      this.contactDate = null;
      this.contactDateObj = null;
      this.datePicker = false;
      this.scheduleEnable = false;
      this.Note = "";
      this.nextContactNote = "";
      this.emailDialog = false;
      this.rescheduleId = null;
      this.rescheduleOffer = null;
      this.offerPicker = false;
      this.emailSelectionShow = false;
      this.emailAppointments = [];
      this.skipConfirmationEmailStatus = false;
      this.skipEmail = false;
      this.scheduleError = "";
      this.calendarSyncFailed = false;
      this.emailType = "";
      this.emailOptions = ['Confirmation', 'ScheduleUpdate', 'Reminder', 'Follow-up', 'ThankYou'];
      this.contactType = "";
      this.loadingStatus = false;
      this.scheduleButtonText = "Create Appointment";
      this.activeDraftKey = null;
      this.draftTypes = {};
      this.draftSent = {};
      this.draftChannels = {};
      this.draftUncertain = {};
      this.textReady = { canSend: false, sending: false, uncertain: false, sent: false };
      this.whatsappReady = { canSend: false, sending: false, uncertain: false, sent: false };
      this.scheduleButtonIconShow = false;
      this.step23ButtonText = "Next";

      this.createdScheduleInSession = null;
      this.isFinalized = false;
      this.confirmCancelDialog = false;
      this.confirmUpdateDialog = false;
      this.actionLogs = [];

      this.section1Open = true;
      this.section2Open = true;
      this.section3Open = false;
      this.hasRecruitableChildrenFlag = false;
      this.step3Section1Open = true;
      this.step3Section2Open = true;
    },

    async initiateVariables(dialogType) {
      switch (dialogType) {
        case "schedule":
          this.stepperPage = "1";
          // If updating an existing schedule, pre-enable the date/time picker
          if (this.scheduleType === 'update') {
            this.dateTimePickerDisable = false;
          }
          break;
        case "email":
          this.stepperPage = "2";
          const source = this.currentSchedule;
          const rows = source.Appointments || [];
          if (selectionIsSaved(source.id, rows)) {
            this.emailAppointments = rows;
          } else {
            const resolved = await schedule.emailAppointments(source.id, rows);
            if (source !== this.currentSchedule || !this.dialog) return;
            this.emailAppointments = resolved;
          }
          this.studyDateTime = this.currentSchedule.AppointmentTime;
          this.contactDate = this.currentFamily?.NextContactDate;
          this.nextContactNote = this.currentFamily?.NextContactNote;
          this.emailDialog = true;
          this.emailSelectionShow = true;
          this.emailOptions = ['Reminder', 'Follow-up', 'ThankYou'];

          this.emailType = "Reminder";
          if (this.currentSchedule.Status === "Confirmed" && (this.currentSchedule.Completed === 1 || this.currentSchedule.Completed === true)) {
            this.emailType = "ThankYou";
          }

          if (["TBD", "Rescheduling", "No Show", "Cancelled"].includes(this.currentSchedule.Status)) {
            this.emailType = "Follow-up";
          }
          // One saved schedule, so one draft.
          this.activeDraftKey = this.emailDrafts[0]?.key ?? null;
          this.draftTypes = { [this.activeDraftKey]: this.emailType };
          this.draftSent = {};
          this.draftChannels = {};
          this.draftUncertain = {};
          this.textReady = { canSend: false, sending: false, uncertain: false, sent: false };
          this.whatsappReady = { canSend: false, sending: false, uncertain: false, sent: false };
          this.decideChannelForActiveDraft();
          break;
      }
    },

    onDialogClose(value) {
      if (!value) {
        this.$emit('close-dialog');
      }
    },

    close() {
      if (this.createdScheduleInSession && !this.isFinalized) {
        this.confirmCancelDialog = true;
      } else {
        this.$emit('close-dialog');
      }
    },

    async cancelSchedule() {
      this.loadingStatus = true;
      if (this.createdScheduleInSession) {
        try {
          // Delete Google Calendar Events
          if (this.createdScheduleInSession.Appointments) {
            for (const app of this.createdScheduleInSession.Appointments) {
              if (app.calendarEventId) {
                await calendar.delete({ 
                  id: app.id,
                  eventId: app.calendarEventId, 
                  FK_Schedule: this.createdScheduleInSession.id,
                  lab: this.store.lab 
                });
              }
            }
          }

          // Delete Schedule
          await schedule.delete({ 
            id: this.createdScheduleInSession.id
          });
          this.addLog("Cancel Schedule", true, "Successfully cancelled schedule and deleted calendar events.");
        } catch (error) {
          console.error(error);
          this.addLog("Cancel Schedule", false, "Failed to cancel schedule.");
        }
      }
      this.loadingStatus = false;
      this.confirmCancelDialog = false;
      this.$emit('close-dialog');
    },

    insertRescheduleOffer(offer) {
      if (Number(offer.scheduleId) !== Number(this.rescheduleId) || !this.offerEmail) return;
      this.offerPicker = false;
      this.rescheduleOffer = { ...offer };
      this.activeEmailRef()?.insertRescheduleBlock();
      this.skipConfirmationEmailStatus = false;
      this.disableStep23 = true;
    },

    async previewScheduleEmail() {
      this.emailQuickPreviewLoading = true;
      try { await this.activeEmailRef()?.previewEmail(); }
      finally { this.emailQuickPreviewLoading = false; }
    },

    async sendEmail() {
      const draft = this.activeDraft;
      if (this.loadingStatus || !draft?.scheduleId || this.draftSent[draft.key]) return;
      this.loadingStatus = true;
      try {
        const receipt = await deliverDraft(draft, this.activeEmailRef());
        if (!receipt) {
          this.addLog("Send Email", false, "Failed to send email.");
          return;
        }
        this.draftSent = { ...this.draftSent, [receipt.key]: true };
        this.disableStep23 = false;
        this.addLog("Send Email", true, receipt.withOffer ? "Sent email with offered times." : "Successfully sent email.");
        if (receipt.expiresAt) this.offerNextContact(receipt.expiresAt);
      } finally {
        this.loadingStatus = false;
      }
    },

    // DRDB notifies staff when the family submits the form, so follow up only if
    // the offer expires without a response.
    offerNextContact(expiresAt) {
      const tz = this.store.timeZone;
      const today = moment().tz(tz).format("YYYY-MM-DD");
      const expiry = moment(expiresAt).tz(tz);
      this.contactDate = expiry.clone().add(1, "day").format("YYYY-MM-DD");
      this.nextContactNote = "Sent offered times on " + today + ". The form expires on " +
        expiry.format("YYYY-MM-DD h:mm A") + ". Follow up if the family has not chosen a time.";
    },

    skipConfirmationEmail(val) {
      this.skipConfirmationEmailStatus = val;
    },

    generateNextContactNote() {
      const tz = this.store.timeZone;
      switch (this.contactType) {
        case "nextStudy":
          this.contactDate = moment(this.studyDateTime).tz(tz).add(7, "days").format("YYYY-MM-DD");
          this.nextContactNote = "The family is about to participate in a study on " + moment(this.studyDateTime).tz(tz).format("YYYY-MM-DD") + ". Contact the family at least 7 days (" + moment(this.studyDateTime).add(7, "days").tz(tz).format("YYYY-MM-DD") + ") after their participation.";
          break;
        case "followUP":
        case "followUpforNoShow":
        case "followUpforCancelledAppointment":
          this.contactDate = moment().tz(tz).startOf("day").add(2, "days").format("YYYY-MM-DD");
          this.nextContactNote = "Action taken today. Follow up in 2 days to confirm their status / participation.";
          break;
        case "rejectAndFutureStudy":
          this.contactDate = moment().tz(tz).startOf("day").add(2, "w").format("YYYY-MM-DD");
          this.nextContactNote = "Rejected participation on " + moment().tz(tz).startOf("day").format("YYYY-MM-DD") + ". Recommend contacting the family for other studies after 2 weeks.";
          break;
        case "Completed":
          this.contactDate = moment(this.studyDateTime).tz(tz).startOf("day").add(1, "w").format("YYYY-MM-DD");
          this.nextContactNote = "Finished a study on " + moment(this.studyDateTime).tz(tz).startOf("day").format("YYYY-MM-DD") + ". Contact the family again for other studies at least after one week.";
          break;
      }
    },

    step12() {
      if (this.skipEmail) {
        this.stepperPage = "3";
        this.emailDialog = false;
      } else {
        const types = {};
        for (const draft of this.emailDrafts) types[draft.key] = this.emailTypeFor(draft.appointments, this.emailType);
        this.draftTypes = types;
        this.activeDraftKey = this.emailDrafts[0]?.key ?? null;
        this.emailType = types[this.activeDraftKey] ?? this.emailType;
        this.stepperPage = "2";
        this.emailDialog = true;
        this.decideChannelForActiveDraft();
        // Rescheduling / No Show: start with the offered-times picker. Closing it
        // keeps the plain "reply with your availability" email.
        if (this.offerEmail && Number(this.activeDraftKey) === Number(this.rescheduleId) && !this.rescheduleOffer) {
          this.offerPicker = true;
        }
      }

      this.loadingStatus = false;
      this.generateNextContactNote();
      this.emailSelectionShow = false;
    },

    // The email type a draft starts with; the last matching appointment status wins, as before.
    emailTypeFor(appointments, fallback) {
      let type = fallback;
      for (const appointment of appointments) {
        switch (appointment.status) {
          case 'Confirmed': type = "Confirmation"; break;
          case 'Update appointment time': type = "ScheduleUpdate"; break;
          case 'Left a message':
          case 'Interested': type = this.reengagementFollowUp ? "Follow-up" : "Introduction"; break;
          case 'Reschedule (need to follow-up)': type = "Reschedule"; break;
          case 'Cancelled': type = "cancelledReminder"; break;
          case 'No Show': type = "noShowReminder"; break;
        }
      }
      return type;
    },

    // Composers are keyed by schedule, so the active draft's is the one whose scheduleId matches.
    activeEmailRef() {
      const refs = [].concat(this.$refs.emailComponentRef || []);
      return refs.find((ref) => ref && String(ref.scheduleId ?? "") === String(this.activeDraft?.scheduleId ?? ""));
    },
    activeTextRef() {
      const refs = [].concat(this.$refs.textComponentRef || []);
      return refs.find((ref) => ref && String(ref.scheduleId ?? "") === String(this.activeDraft?.scheduleId ?? ""));
    },
    activeWhatsAppRef() {
      const refs = [].concat(this.$refs.whatsappComponentRef || []);
      return refs.find((ref) => ref && String(ref.scheduleId ?? "") === String(this.activeDraft?.scheduleId ?? ""));
    },
    onTextReady(payload) {
      if (String(payload?.scheduleId ?? "") === String(this.activeDraft?.scheduleId ?? "")) this.textReady = payload;
    },
    onWhatsAppReady(payload) {
      if (String(payload?.scheduleId ?? "") === String(this.activeDraft?.scheduleId ?? "")) this.whatsappReady = payload;
    },
    async sendText() {
      const draft = this.activeDraft;
      if (this.loadingStatus || !draft?.scheduleId || this.draftSent[draft.key] || this.draftUncertain[draft.key]) return;
      const ref = this.activeTextRef();
      if (!ref) return;
      this.loadingStatus = true;
      try {
        const result = await ref.sendText();
        if (!result) return;
        if (["accepted", "sent", "delivered"].includes(result.state)) {
          this.draftSent = { ...this.draftSent, [draft.key]: true };
          this.disableStep23 = false;
          this.addLog("Send Text", true, "Successfully sent text.");
        } else if (result.state === "uncertain") {
          this.draftUncertain = { ...this.draftUncertain, [draft.key]: true };
          this.addLog("Send Text", false, "It is not yet known whether the text was sent.");
        } else if (result.state === "failed") {
          this.addLog("Send Text", false, result.errorCode ? `Text failed (${result.errorCode}).` : "Text failed.");
        }
      } finally {
        this.loadingStatus = false;
      }
    },
    async sendWhatsApp() {
      const draft = this.activeDraft;
      if (this.loadingStatus || !draft?.scheduleId || this.draftSent[draft.key] || this.draftUncertain[draft.key]) return;
      const ref = this.activeWhatsAppRef();
      if (!ref) return;
      this.loadingStatus = true;
      try {
        const result = await ref.sendText();
        if (!result) return;
        if (["accepted", "sent", "delivered"].includes(result.state)) {
          this.draftSent = { ...this.draftSent, [draft.key]: true };
          this.disableStep23 = false;
          this.addLog("Send WhatsApp", true, "Successfully sent WhatsApp message.");
        } else if (result.state === "uncertain") {
          this.draftUncertain = { ...this.draftUncertain, [draft.key]: true };
          this.addLog("Send WhatsApp", false, "It is not yet known whether the WhatsApp message was sent.");
        } else if (result.state === "failed") {
          this.addLog("Send WhatsApp", false, result.errorCode ? `WhatsApp failed (${result.errorCode}).` : "WhatsApp failed.");
        }
      } finally {
        this.loadingStatus = false;
      }
    },
    // Use the family preference, then the lab default. Never override a manual selection.
    // Any failure leaves Email selected, with no error dialog.
    async decideChannelForActiveDraft() {
      const draft = this.activeDraft;
      const key = this.activeDraftKey;
      const type = this.emailType;
      if (!draft?.scheduleId || key === null || key === undefined || this.store.trainingMode ||
          !TEXT_TYPES.includes(type) || this.activeOffer || !this.currentFamily?.id) return;
      try {
        const { data } = await sms.getFamily(this.currentFamily.id);
        const choice = data?.settings?.PreferredChannel;
        const preferred = !choice || choice === "default" ? data?.defaultContactMethod : choice;
        if ((preferred !== "text" && preferred !== "whatsapp") || this.activeDraftKey !== key || this.emailType !== type) return;
        const { data: preview } = await sms.previewText({ scheduleId: draft.scheduleId, appointmentIds: draft.appointments.map((appointment) => appointment.id), type, channel: preferred === "whatsapp" ? "whatsapp" : "sms" });
        if (!preview?.eligible || this.draftChannels[key] || this.activeDraftKey !== key || this.emailType !== type) return;
        this.draftChannels = { ...this.draftChannels, [key]: preferred };
        this.$nextTick(() => (preferred === "whatsapp" ? this.activeWhatsAppRef() : this.activeTextRef())?.refresh());
      } catch {
        // Text or WhatsApp is not set up; Email stays usable.
      }
    },

    step23() {
      if (this.emailType === "ThankYou" || this.emailType === "Reminder") {
        this.close();
      } else {
        this.stepperPage = "3";
        this.emailDialog = false;
      }
    },

    async finalizeSchedule() {
      try {
        await family.update({
          id: this.currentFamily?.id,
          NextContactDate: this.contactDate,
          LastContactDate: moment().tz(this.store.timeZone).startOf("day").format("YYYY-MM-DD"),
          NextContactNote: this.nextContactNote,
        });
        this.isFinalized = true;
        this.close();
      } catch (error) {
        console.error(error);
      }
    },
  },
  computed: {
    // Saved appointments grouped by schedule: an email never mixes schedules.
    emailDrafts() {
      return groupDrafts(this.emailAppointments).map((draft) => ({
        ...draft,
        label: draft.scheduleId ? "Schedule #" + draft.scheduleId + " · " + draft.appointments.map((appointment) => appointment.Child?.Name?.split(" ")[0]).filter(Boolean).join(", ") : "Unsaved appointments",
      }));
    },
    activeDraft() {
      return this.emailDrafts.find((draft) => draft.key === String(this.activeDraftKey)) || this.emailDrafts[0] || null;
    },
    showTextToggle() {
      if (this.store.trainingMode) return false;
      if (!TEXT_TYPES.includes(this.emailType)) return false;
      if (this.activeOffer) return false;
      return true;
    },
    isTextChannel() {
      return this.showTextToggle && this.draftChannels[this.activeDraftKey] === "text";
    },
    isWhatsAppChannel() {
      return this.showTextToggle && this.draftChannels[this.activeDraftKey] === "whatsapp";
    },
    isMessageChannel() {
      return this.isTextChannel || this.isWhatsAppChannel;
    },
    activeChannel: {
      get() { return this.showTextToggle ? (this.draftChannels[this.activeDraftKey] || "email") : "email"; },
      set(value) {
        if (this.activeDraftKey === null || this.activeDraftKey === undefined) return;
        this.draftChannels = { ...this.draftChannels, [this.activeDraftKey]: value };
        if (value === "text") this.$nextTick(() => this.activeTextRef()?.refresh());
        if (value === "whatsapp") this.$nextTick(() => this.activeWhatsAppRef()?.refresh());
      },
    },
    emailButtonIconShow() {
      return !!this.draftSent[this.activeDraftKey];
    },
    emailButtonText() {
      return this.emailButtonIconShow ? "Email sent!" : "Send email";
    },
    activeOffer() {
      return this.offerEmail && this.rescheduleOffer?.id &&
        Number(this.rescheduleOffer.scheduleId) === Number(this.activeDraft?.scheduleId)
        ? this.rescheduleOffer : null;
    },
    offerEmail() {
      return ["Reschedule", "noShowReminder"].includes(this.emailType);
    },
    step2Editable() {
      if (Number(this.stepperPage) >= 2) return true;
      if (this.stepperPage === '3') return true;
      if (this.stepperPage === '1' && this.createdScheduleInSession) return true;
      return false;
    },
    step3Editable() {
      if (Number(this.stepperPage) >= 3) return true;
      if (this.stepperPage === '1') return false;
      if (this.stepperPage === '2' && this.isFinalized) return true;
      return false;
    },
    daysLate() {
      if (this.contactDate) {
        let differentDays = moment.duration(moment(this.contactDate).startOf("day").diff(moment().startOf("day"))).asDays();
        return differentDays + " days later";
      } else {
        return "";
      }
    },
  },
  watch: {
    // Switching drafts shows that schedule's own email type.
    activeDraftKey(key) {
      if (key !== null && this.draftTypes[key]) this.emailType = this.draftTypes[key];
      this.textReady = { canSend: false, sending: false, uncertain: false, sent: false };
      this.whatsappReady = { canSend: false, sending: false, uncertain: false, sent: false };
      if (this.isTextChannel) this.$nextTick(() => this.activeTextRef()?.refresh());
      if (this.isWhatsAppChannel) this.$nextTick(() => this.activeWhatsAppRef()?.refresh());
    },
    dialog(val) {
      if (val) {
        // Eligibility for additional studies depends on the current study list.
        studyService.refreshStoreStudies();
      }
      if (!val) {
        if (this.$refs.dateTimePickerComp) this.$refs.dateTimePickerComp.resetDateTime();
        if (this.$refs.appointmentDetailsRef) this.$refs.appointmentDetailsRef.resetVariables();
        this.resetVariables();
      }
    },
    currentSchedule(newVal) {
      if (newVal) {
        this.Note = newVal.Note || "";
        this.nextContactNote = newVal.nextContactNote || "";
        this.scheduleButtonText = (this.scheduleType === 'create') ? "Create Appointment" : "Update Appointment";

        this.initiateVariables(this.dialogType);

        // For the create path, dateTimePickerDisable is driven by parentResponse
        if (this.scheduleType === 'create') {
          this.dateTimePickerDisable = (this.parentResponse !== 'Confirmed');

          switch (this.parentResponse) {
            case 'Interested':
            case 'Left a message':
            case 'Rejected':
              this.scheduleEnable = true;
              break;
          }
        }
        // For the update path, initiateVariables already handles dateTimePickerDisable
      }
    },
  },
  mounted() {
    if (this.currentSchedule) {
      this.Note = this.currentSchedule.Note || "";
      this.nextContactNote = this.currentSchedule.nextContactNote || "";
      this.scheduleButtonText = (this.scheduleType === 'create') ? "Create Schedule" : "Update Schedule";

      this.initiateVariables(this.dialogType);
      this.dateTimePickerDisable = (this.parentResponse !== 'Confirmed');

      switch (this.parentResponse) {
        case 'Interested':
        case 'Left a message':
        case 'Rejected':
          this.scheduleEnable = true;
          break;
      }
    }
  }
}
</script>

<style scoped>
.v-card__subtitle,
.v-card__text,
.v-card__title {
  padding: 4px 16px;
}
</style>

<style>
.schedule-dialog-overlay {
  max-height: 96vh !important;
  overflow-y: auto !important;
}

/* All steps share one height; the body scrolls/flexes and the action bar stays visible */
.dialog-step-card {
  display: flex;
  flex-direction: column;
  height: min(calc(96vh - 110px), 900px);
}

.dialog-step-card > * {
  flex-shrink: 0;
}

.dialog-step-card > .dialog-step-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}
</style>

<style scoped>
.section-header {
  display: flex;
  align-items: center;
  padding: 8px 4px;
  cursor: pointer;
  border-radius: 4px;
  user-select: none;
}
.section-header:hover {
  background-color: rgba(var(--v-theme-primary), 0.04);
}
.section-body {
  padding: 4px 0 8px 0;
}
</style>
