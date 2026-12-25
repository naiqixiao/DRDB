<template>
  <div class="email-compose">
    <ConfirmDlg ref="confirmD" />
    <!-- Error alert -->
    <v-alert v-if="!familyInfo.Email" type="error" variant="tonal" density="compact" class="mb-4" border="start">
      <template v-slot:prepend>
        <v-icon>mdi-email-off-outline</v-icon>
      </template>
      Participant email is not available.
    </v-alert>

    <!-- Recipient & Subject (compact header) -->
    <div class="email-header">
      <div class="email-field">
        <span class="email-field-label">TO</span>
        <v-text-field
          hide-details
          v-model="emailAddress"
          :rules="$rules.email"
          @update:model-value="checkEmail"
          @blur="refreshConversation"
          variant="plain"
          density="compact"
          class="email-field-input"
          placeholder="recipient@email.com"
        ></v-text-field>
      </div>
      <v-divider></v-divider>
      <div class="email-field">
        <span class="email-field-label">SUBJECT</span>
        <v-text-field
          hide-details
          v-model="emailSubject"
          :readonly="Boolean(conversation?.locked)"
          variant="plain"
          density="compact"
          class="email-field-input"
          placeholder="Email subject..."
        ></v-text-field>
      </div>
    </div>

    <v-alert v-if="needsRebuild" type="warning" density="compact">
      The booking changed. Rebuilding replaces your draft with the latest visit details.
      <v-btn v-if="canRebuild" variant="text" size="small" @click="rebuildDraft">Rebuild draft</v-btn>
      <span v-else>Reopen the schedule to choose the appropriate email.</span>
    </v-alert>
    <v-alert v-else-if="needsPreview" type="info" density="compact">Preview the updated draft before sending.</v-alert>
    <div v-if="conversationNote" class="text-caption d-flex align-center flex-wrap mt-1" style="gap: 4px; line-height: 1.4;" role="status">
      <v-icon size="14">mdi-email-multiple-outline</v-icon>
      <span>{{ conversationNote }}</span>
      <v-btn v-if="conversation?.locked" size="x-small" variant="text" color="primary" @click="startNewConversation">Start a new conversation</v-btn>
      <v-btn v-else-if="restartConversation" size="x-small" variant="text" color="primary" @click="keepConversation">Keep the existing conversation</v-btn>
    </div>

    <v-select v-if="emailType === 'Introduction' && introductionSubjectChoices.length > 1 && !conversation?.locked"
      :model-value="emailSubject"
      :items="introductionSubjectChoices" label="Choose a suggested subject"
      variant="outlined" density="compact" class="mt-3" hide-details
      @update:model-value="emailSubject = $event" />

    <div v-if="!hidePreviewButton" class="d-flex justify-end mb-2">
      <v-btn variant="text" size="small" prepend-icon="mdi-email-outline" :loading="emailPreviewLoading" @click="previewEmail">Preview email</v-btn>
    </div>
    <v-dialog v-model="emailPreviewOpen" max-width="760">
      <v-card>
        <v-card-title class="d-flex align-center">Email preview<v-spacer /><v-btn icon="mdi-close" variant="text" aria-label="Close email preview" @click="emailPreviewOpen = false" /></v-card-title>
        <v-alert v-if="previewWarning" type="warning" density="compact">{{ previewWarning }}</v-alert>
        <iframe title="Outgoing email preview" sandbox="" :srcdoc="emailPreviewHtml" style="width:100%;height:70vh;border:0;"></iframe>
      </v-card>
    </v-dialog>

    <!-- Email body editor with floating AI tools -->
    <div class="email-editor-area">
      <div class="email-body-wrapper">
        <RichTextEditor :key="offerBlock ? timeOffer.id : 0" v-model="emailBody" :offer-html="offerBlock" />
      </div>

      <div
        v-if="hasAiResults"
        class="ai-float-panel"
      >
        <v-btn
          icon="mdi-close"
          size="x-small"
          variant="text"
          class="ai-float-close"
          @click="closeAiPanel"
        ></v-btn>
        <v-alert v-if="polishError" type="warning" variant="tonal" density="compact" class="mt-2">
          {{ polishError }}
        </v-alert>
        <v-card v-if="polishDraft" variant="outlined" class="ai-personalization-card mt-2">
          <div class="ai-personalization-label">
            <v-icon size="16">mdi-creation</v-icon>
            Polished preview
          </div>
          <p v-if="canChangeSubject && polishDraft.polishedSubject && polishDraft.polishedSubject !== emailSubject" class="ai-subject-suggestion">
            Suggested subject: {{ polishDraft.polishedSubject }}
          </p>
          <div class="ai-polish-preview" v-html="sanitizedPolishedBody"></div>
          <div class="ai-personalization-card-actions">
            <v-btn size="small" color="primary" variant="flat" @click="acceptPolish">
              Replace draft
            </v-btn>
            <v-btn size="small" variant="text" @click="dismissPolish">Discard</v-btn>
          </div>
        </v-card>

        <v-alert v-if="personalizationError" type="warning" variant="tonal" density="compact" class="mt-2">
          {{ personalizationError }}
        </v-alert>
        <v-card v-if="personalizationDraft" variant="outlined" class="ai-personalization-card mt-2">
          <div class="ai-personalization-label">
            <v-icon size="16">mdi-creation</v-icon>
            AI suggestion · {{ personalizationDraft.tone }} tone
          </div>
          <p v-if="personalizationDraft.personalizationText" class="ai-personalization-text">
            {{ personalizationDraft.personalizationText }}
          </p>
          <p v-if="canChangeSubject && personalizationDraft.subjectSuggestion" class="ai-subject-suggestion">
            Suggested subject: {{ personalizationDraft.subjectSuggestion }}
          </p>
          <div class="ai-personalization-card-actions">
            <v-btn size="small" color="primary" variant="flat" @click="acceptPersonalization">
              Insert paragraph
            </v-btn>
            <v-btn
              v-if="canChangeSubject && personalizationDraft.subjectSuggestion"
              size="small"
              color="primary"
              variant="text"
              @click="useSubjectSuggestion"
            >
              Use subject
            </v-btn>
            <v-btn size="small" variant="text" @click="dismissPersonalization">Dismiss</v-btn>
          </div>
        </v-card>
      </div>

      <div v-if="canPolish || canPersonalize" class="ai-fab-group">
        <v-btn
          v-if="canPolish"
          rounded="pill"
          size="small"
          color="secondary"
          elevation="4"
          prepend-icon="mdi-creation"
          :loading="polishLoading"
          title="Rewrites wording only — review before replacing"
          @click="generatePolish"
        >
          Polish
        </v-btn>
        <v-btn
          v-if="canPersonalize"
          rounded="pill"
          size="small"
          color="primary"
          elevation="4"
          prepend-icon="mdi-auto-fix"
          :loading="personalizationLoading"
          title="Draft only — review before sending"
          @click="generatePersonalization"
        >
          Personalize
        </v-btn>
      </div>
    </div>
  </div>
</template>

<script>
import { selectionIsSaved } from "@/utils/scheduleEmailDrafts";
import { availabilityRequest, insertOfferMarker, offerMarker } from '@/utils/offerEmail';
import email from "@/services/email";
import family from "@/services/family";
import ai from "@/services/ai";
import { canUseAi, refreshAiStatus } from "@/utils/aiStatus";
import moment from "moment-timezone";
import { canSuggestSubject, requiresRebuild, visitEmail, visitTime } from "@/utils/emailConversation";
import { buildConfirmationOpening } from "@/assets/JS/emailOpenings";
import DOMPurify from "dompurify";
import RichTextEditor from "@/components/RichTextEditor.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";

const POLISH_ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "u", "ul", "ol", "li", "a"];
const POLISH_ALLOWED_ATTR = ["href", "target", "rel"];

import { useMainStore } from "@/stores/mainStore";

export default {
  setup() {
    const store = useMainStore();
    return { store };
  },
  name: "emailComponent",
  components: {
    RichTextEditor,
    ConfirmDlg
  },
  props: {
    emailType: String,
    // Every participation email belongs to exactly one saved schedule.
    scheduleId: { type: [Number, String], default: null },
    appointmentTime: String,
    familyInfo: {
      type: Object,
      default: () => ({})
    },
    appointments: {
      type: Array,
      default: () => []
    },
    dialog: Boolean,
    hidePreviewButton: Boolean,
    // A Follow-up sent to re-engage a family invited to this study before:
    // the earlier contact may have been long ago or by phone, so the email
    // says so and repeats the study description.
    reengagement: Boolean,
    // For emailType "TimeOffer": { links, expiresAt, timeZone, prefilled }.
    timeOffer: { type: Object, default: null },
  },
  data() {
    return {
      emailPreviewOpen: false,
      emailPreviewLoading: false,
      emailPreviewHtml: "",
      previewWarning: "",
      emailAddress: "",
      emailUpdate: false,
      emailBody: "",
      // Personal opening of a study invitation: its HTML once inserted, and the pending request.
      personalOpening: "",
      openingRequest: 0,
      openingPending: null,
      replacedRequest: false,
      emailSubject: "",
      // What sending now would do to the schedule's conversations (see refreshConversation).
      conversation: null,
      draftBooking: null,
      draftSelection: null,
      replacementTime: null,
      needsRebuild: false,
      needsPreview: false,
      operationId: null,
      revisionRequest: 0,
      conversationPending: null,
      restartConversation: false,
      personalizationLoading: false,
      personalizationError: "",
      personalizationDraft: null,
      polishLoading: false,
      polishError: "",
      polishDraft: null,
    };
  },
  methods: {
    childNames() {
      if (!this.appointments || this.appointments.length === 0) return "";
      let nameList = this.appointments.map((appointment) => {
        if (appointment.Child && appointment.Child.Name) {
          return appointment.Child.Name.split(" ")[0];
        }
        return "";
      }).filter(name => name !== "");

      nameList = Array.from(new Set(nameList));

      let childNames = "";

      if (nameList.length <= 2) {
        childNames = nameList.join(" and ");
      } else {
        childNames = "your " + nameList.length + " children";
      }
      return childNames;
    },

    checkEmail() {
      this.emailUpdate = true;
    },

    // Ask the server whether this email continues the schedule's conversation. A continuation keeps
    // the saved subject so Gmail shows one thread; the returned token proves the booking, recipients,
    // offer and conversation are unchanged when the email is sent.
    applyConversation(info) {
      this.conversation = info;
      if (this.draftSelection && this.draftSelection !== info.selectionRevision) {
        this.needsRebuild = true;
        return;
      }
      this.draftSelection = info.selectionRevision;
      if (requiresRebuild(info, this.draftBooking, this.emailType, this.draftTime, this.store.timeZone)) {
        this.needsRebuild = true;
        return;
      }
      this.draftBooking = info.booking;
      if (info.locked) this.emailSubject = info.subject;
    },

    rebuildDraft() {
      if (!this.canRebuild) return;
      this.replacementTime = visitTime(this.conversation.appointmentTime, this.store.timeZone);
      this.draftBooking = this.conversation.booking;
      this.needsRebuild = false;
      this.needsPreview = true;
      this.initializeEmail();
    },

    refreshConversation() {
      const revision = ++this.revisionRequest;
      if (!this.dialog || !this.emailType || !selectionIsSaved(this.scheduleId, this.appointments)) {
        this.conversation = null;
        return Promise.resolve();
      }
      const request = {
        scheduleId: this.scheduleId, emailType: this.emailType, to: this.familyInfo.NamePrimary + " <" + this.emailAddress + ">", subject: this.emailSubject,
        appointmentIds: this.appointments.map(appointment => appointment.id),
        ...((this.emailType === "TimeOffer" || this.offerBlock) && this.timeOffer?.id ? { timeOfferId: this.timeOffer.id } : {}),
        ...(this.restartConversation ? { restartConversation: true } : {}),
      };
      const pending = email.conversation(request).then(({ data }) => {
        if (revision === this.revisionRequest) this.applyConversation(data);
      }, error => {
        if (revision !== this.revisionRequest) return;
        this.conversation = null;
        if (error?.response?.data?.code === "VISIT_NOT_CONFIRMED") this.needsRebuild = true;
      }).finally(() => {
        if (this.conversationPending === pending) this.conversationPending = null;
      });
      this.conversationPending = pending;
      return pending;
    },

    startNewConversation() {
      this.restartConversation = true;
      return this.refreshConversation();
    },

    keepConversation() {
      this.restartConversation = false;
      return this.refreshConversation();
    },

    initializeEmail() {
      this.operationId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
      this.restartConversation = false;
      this.resetPersonalization();
      this.resetPolish();
      this.emailBody = this.generateEmailBody();
      this.addPersonalOpening();
      if (this.offerBlock) this.insertRescheduleBlock();

      switch (this.emailType) {
        case "Confirmation":
          this.emailSubject = "Study appointment for " + this.childNames() + " on " + moment.tz(this.draftTime, this.store.timeZone || moment.tz.guess()).format("MMM D (ddd), [at] h:mma");
          break;
        case "ScheduleUpdate":
          this.emailSubject = "An update on your visit on " + moment.tz(this.draftTime, this.store.timeZone || moment.tz.guess()).format("MMM D (ddd), [at] h:mma");
          break;
        case "Introduction":
          this.emailSubject = this.introductionSubjectChoices[1]?.value || this.defaultIntroductionSubject;
          break;
        case "Reschedule":
        case "cancelledReminder":
        case "noShowReminder":
          this.emailSubject = "Reschedule " + this.childNames() + "'s study appointment";
          break;
        case "Follow-up":
          this.emailSubject = this.reengagement
            ? "Still interested? An invitation for " + this.childNames()
            : "We would love to hear from you: Invitation to participate in our study";
          break;
        case "Reminder":
          this.emailSubject = "Reminder for your study appointment with " + this.childNames();
          break;
        case "TimeOffer":
          this.emailSubject = "Choose a time for " + this.childNames() + "'s study visit";
          break;
        case "ThankYou":
          this.emailSubject = "Thank you for your participation!";
          break;
      }
      this.refreshConversation();
    },

    // Study invitations start with the same kind of personal line as reminders. It arrives after
    // the draft, so it is only added while staff have not changed the text yet.
    addPersonalOpening() {
      const request = ++this.openingRequest;
      this.personalOpening = "";
      this.openingPending = null;
      if (this.emailType !== "Introduction" || !selectionIsSaved(this.scheduleId, this.appointments)) return Promise.resolve();
      const draft = this.plainText(this.emailBody);
      const scheduleId = this.scheduleId;
      const appointmentIds = this.appointments.map(appointment => appointment.id).join(",");
      const pending = email.invitationOpening({
        scheduleId: this.scheduleId, appointmentIds: this.appointments.map(appointment => appointment.id),
      }).then(({ data }) => {
        if (request !== this.openingRequest || !data?.opening || this.plainText(this.emailBody) !== draft ||
            this.scheduleId !== scheduleId || this.appointments.map(appointment => appointment.id).join(",") !== appointmentIds) return;
        this.personalOpening = data.opening;
        this.emailBody = this.insertAfterGreeting(this.emailBody, data.opening);
      }).catch(() => {
        // The invitation is complete without it.
      }).finally(() => {
        if (request === this.openingRequest) this.openingPending = null;
      });
      this.openingPending = pending;
      return pending;
    },

    // Drop only an opening still in flight so a late reply cannot change the draft as shown.
    // An opening already in the draft is left alone: sending it must still be remembered.
    cancelPersonalOpening() {
      if (!this.openingPending) return;
      this.openingRequest++;
      this.openingPending = null;
    },

    // Clear all opening state for a new draft or a closed dialog.
    resetPersonalOpening() {
      this.openingRequest++;
      this.personalOpening = "";
      this.openingPending = null;
    },

    // Text only: the editor rewrites markup and spacing without anyone editing the draft.
    plainText(html) {
      return new DOMParser().parseFromString(html || "", "text/html").body.textContent.replace(/\s+/g, "");
    },

    insertAfterGreeting(body, paragraph) {
      const end = body.indexOf("</p>");
      return end >= 0 ? body.slice(0, end + 4) + paragraph + body.slice(end + 4) : paragraph + body;
    },

    // AI text follows the personal opening when the draft has one, else the greeting.
    insertAfterPersonalOpening(body, paragraph) {
      if (this.hasPersonalOpening()) {
        const first = body.indexOf("</p>");
        const second = first >= 0 ? body.indexOf("</p>", first + 4) : -1;
        if (second >= 0) return body.slice(0, second + 4) + paragraph + body.slice(second + 4);
      }
      return this.insertAfterGreeting(body, paragraph);
    },

    // Whether the draft still carries the personal opening, so sending it can be remembered.
    hasPersonalOpening() {
      const line = this.plainText(this.personalOpening);
      return Boolean(line) && this.plainText(this.emailBody).includes(line);
    },

    resetPersonalization() {
      this.personalizationLoading = false;
      this.personalizationError = "";
      this.personalizationDraft = null;
    },

    resetPolish() {
      this.polishLoading = false;
      this.polishError = "";
      this.polishDraft = null;
    },

    async generatePersonalization() {
      this.personalizationLoading = true;
      this.personalizationError = "";
      this.personalizationDraft = null;
      try {
        const appointmentIds = this.appointments.map((appointment) => appointment.id).filter(Boolean);
        const result = await ai.emailPersonalization({
          familyId: this.familyInfo.id,
          appointmentIds,
          emailType: this.emailType,
        });
        if (!result.data.personalizationText && !result.data.subjectSuggestion) {
          this.personalizationError = "No safe personalization was found for this family and study.";
          this.personalizationDraft = null;
        } else {
          this.personalizationDraft = result.data;
        }
      } catch (error) {
        this.personalizationError = error.response?.data?.error ||
          "Personalization is unavailable. Your original draft is unchanged.";
      } finally {
        this.personalizationLoading = false;
      }
    },

    acceptPersonalization() {
      if (!this.personalizationDraft?.personalizationText) return;
      const text = this.escapeHtml(this.personalizationDraft.personalizationText);
      const paragraph = "<p>" + text + "</p>";
      this.emailBody = this.insertAfterPersonalOpening(this.emailBody, paragraph);
      this.personalizationDraft = null;
      this.personalizationError = "Personalization inserted. Please review it before sending.";
    },

    useSubjectSuggestion() {
      if (!this.canChangeSubject || !this.personalizationDraft?.subjectSuggestion) return;
      this.emailSubject = this.personalizationDraft.subjectSuggestion;
      this.personalizationError = "Subject suggestion applied. Please review it before sending.";
    },

    dismissPersonalization() {
      this.personalizationDraft = null;
      this.personalizationError = "";
    },

    async generatePolish() {
      this.polishLoading = true;
      this.polishError = "";
      this.polishDraft = null;
      try {
        const appointmentIds = this.appointments.map((appointment) => appointment.id).filter(Boolean);
        const result = await ai.polishEmail({
          familyId: this.familyInfo.id,
          appointmentIds,
          emailType: this.emailType,
          subject: this.emailSubject,
          body: this.emailBody,
        });
        if (this.offerBlock) return;
        if (!result.data.polishedBody) {
          this.polishError = "The AI provider did not return a polished draft. Your current draft is unchanged.";
        } else {
          this.polishDraft = result.data;
        }
      } catch (error) {
        this.polishError = error.response?.data?.error ||
          "Polishing is unavailable. Your current draft is unchanged.";
      } finally {
        this.polishLoading = false;
      }
    },

    acceptPolish() {
      if (!this.polishDraft?.polishedBody) return;
      this.emailBody = this.sanitizedPolishedBody;
      if (this.canChangeSubject && this.polishDraft.polishedSubject) {
        this.emailSubject = this.polishDraft.polishedSubject;
      }
      this.polishDraft = null;
      this.polishError = "Polished draft applied. Please review it before sending.";
    },

    closeAiPanel() {
      this.dismissPolish();
      this.dismissPersonalization();
    },

    dismissPolish() {
      this.polishDraft = null;
      this.polishError = "";
    },

    escapeHtml(value) {
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    },

    insertRescheduleBlock() {
      if (this.emailBody.includes(offerMarker)) {
        const first = this.emailBody.indexOf(offerMarker) + offerMarker.length;
        this.emailBody = this.emailBody.slice(0, first) + this.emailBody.slice(first).replaceAll(offerMarker, "");
        return;
      }
      const updated = insertOfferMarker(this.emailBody);
      this.replacedRequest = this.emailBody.includes(availabilityRequest) && !updated.includes(availabilityRequest);
      this.emailBody = updated;
    },

    generateEmailBody() {
      const opening = this.emailOpening();
      const location = this.store.transportationInstructions;
      const name = this.store.name;
      const role = this.store.role;

      const closing =
        (this.store.emailClosing || "") +
        "<p>Best,<br>" +
        name +
        "<br>" +
        role +
        "<br>" +
        this.store.labName + "</p>";

      const TYclosing =
        (this.store.tyEmailClosing || "") +
        "<p>Best,<br>" +
        name +
        "<br>" +
        role +
        "<br>" +
        this.store.labName + "</p>";

      const studyInfo = this.emailStudyInfo();
      let emailObj = "";

      if (this.emailType === "TimeOffer") {
        emailObj = opening + offerMarker + closing;
      } else if (this.emailType === "ThankYou") {
        emailObj = opening + studyInfo + TYclosing;
      } else {
        if (this.appointments && this.appointments.length > 0 && this.appointments.every(a => a.Study?.StudyType === "Online")) {
          emailObj = opening + studyInfo + "<p>This study is an online study. You can participate at home! :)</p>" + closing;
        } else {
          emailObj = opening + studyInfo + (location || "") + closing;
        }
      }

      emailObj = emailObj.replace(/<p>/g, "<p style='margin: 0 0 1em 0; padding: 0;'>");

      return emailObj;
    },

    emailOpening() {
      if (this.appointments && this.appointments.length > 0) {
        let opening = "";
        let parentName = "Caregiver";
        if (this.familyInfo.NamePrimary) {
          parentName = this.familyInfo.NamePrimary.split(" ")[0];
        }

        switch (this.emailType) {
          case "Confirmation":
            opening = buildConfirmationOpening({ parentName, childNames: this.childNames() });
            break;
          case "ScheduleUpdate":
            opening = "<p>Dear " + this.escapeHtml(parentName) + ",</p><p>This is an update on your visit with <strong>" + this.escapeHtml(this.childNames()) + "</strong>. Your updated appointment details are included here.</p>";
            break;
          case "Introduction":
            opening = "<p>Dear " + parentName + ",</p><p>We are " + this.store.labName + ". We would love to have you and " + this.childNames() + " to participate in our study.</p><p>Here is the information about the study:</p>";
            break;
          case "Reschedule":
            opening = "<p>Dear " + parentName + ",</p><p>I'm happy to schedule another visit for you and " + this.childNames() + ".</p><p>" + availabilityRequest + "</p>";
            break;
          case "cancelledReminder":
            opening = "<p>Dear " + parentName + ",</p><p>We are sorry for the cancellation of " + this.childNames() + "'s study appointment. We are looking forward to your visit soon.</p><p>We would appreciate it if you could provide us with your availability by replying to this email. We will do our best to find a time that works for you and " + this.childNames() + ".</p>";
            break;
          case "noShowReminder":
            opening = "<p>Dear " + parentName + ",</p><p>We missed you and " + this.childNames() + " today. We hope everything is okay.</p><p>We understand that life can get busy and unpredictable sometimes. We're happy to reschedule your child's visit to our lab, if you're still interested in participating.</p><p>" + availabilityRequest + "</p>";
            break;
          case "Follow-up":
            if (this.reengagement) {
              opening = "<p>Dear " + parentName + ",</p><p>This is " + this.store.labName + ". We reached out a while ago about " + this.childNames() + " taking part in one of our studies, and we haven't heard back. We understand that things get busy! We would still love to have you and " + this.childNames() + " join us if you're interested.</p>";
              break;
            }
            opening = "<p>Dear " + parentName + ",</p><p>This is " + this.store.labName + ". We hope this email finds you well!</p><p>We are writing to follow up with our previous email regarding inviting " + this.childNames() + " to participate in our study.</p><p>We would appreciate it if you could provide us with your availability by replying to this email. We will do our best to find a time that works for you and " + this.childNames() + ".</p>";
            break;
          case "TimeOffer":
            opening = "<p>Dear " + this.escapeHtml(parentName) + ",</p><p>Thank you for your interest in our study with " + this.escapeHtml(this.childNames()) + "!</p>";
            break;
          case "ThankYou":
            opening = "<p>Dear " + parentName + ",</p><p>Thank you so much for participating in our study with " + this.childNames() + "! We had a wonderful time with you both! :-) </p>";
            break;
          case "Reminder":
            opening = `<p>Dear ${this.escapeHtml(parentName)},</p><p>This is a reminder about your visit with ${this.escapeHtml(this.childNames())}.</p>`;
            break;
        }
        return opening;
      }
      return "";
    },

    // Matches server/api/utils/pronouns.js, which fills the automatic reminders.
    fillPronouns(template, sex) {
      const forms = {
        F: { "he/she": "she", "him/her": "her", "his/her": "her" },
        M: { "he/she": "he", "him/her": "him", "his/her": "his" },
      }[sex] || { "he/she": "they", "him/her": "them", "his/her": "their" };
      return template.replace(/\$\{\{(he\/she|him\/her|his\/her)\}\}/g, (match, key, offset, whole) => {
        const before = whole.slice(0, offset).replace(/<\/?(p|div|br|li|h\d)[^>]*>/gi, ".").replace(/<[^>]*>|&nbsp;/g, "").trim();
        const word = forms[key];
        return !before || /[.!?]$/.test(before) ? word[0].toUpperCase() + word.slice(1) : word;
      });
    },

    visitInstructions(appointment, text) {
      const online = appointment.Study.StudyType === "Online";
      const mixed = this.appointments.some(a => (a.Study.StudyType === "Online") !== online);
      const heading = mixed || (this.emailType === "Reminder" && this.appointments.length > 1)
        ? `<p><strong>${this.escapeHtml(appointment.Study.StudyName)} — ${online ? "Online" : "In person"}</strong></p>`
        : "";
      // The server puts the saved joining URL in the appointment card, even if the template omits it.
      return heading + text.replaceAll("${{ZoomLink}}", "Please contact the lab if you need help joining.");
    },

    emailStudyInfo() {
      let studyInfo = "";
      let emailBodyList = [];

      switch (this.emailType) {
        case "Reminder":
          this.appointments.forEach(appointment => {
            const template = appointment.Study.ReminderTemplate || "";
            const text = this.fillPronouns(template, appointment.Child?.Sex)
              .replaceAll("${{childName}}", () => this.escapeHtml(appointment.Child?.Name?.split(" ")[0] || "your child"));
            emailBodyList.push(this.visitInstructions(appointment, text));
          });
          break;

        case "Confirmation":
        case "ScheduleUpdate":
          this.appointments.forEach((appointment) => {
            let emailBody = appointment.Study.EmailTemplate || "";
            if (appointment.Child.Sex === "F") {
              emailBody = emailBody.replace(/\${{he\/she}}/g, "she");
              emailBody = emailBody.replace(/\${{his\/her}}/g, "her");
              emailBody = emailBody.replace(/\${{him\/her}}/g, "her");
            } else {
              emailBody = emailBody.replace(/\${{he\/she}}/g, "he");
              emailBody = emailBody.replace(/\${{his\/her}}/g, "his");
              emailBody = emailBody.replace(/\${{him\/her}}/g, "him");
            }

            emailBody = emailBody.replace(/\${{childName}}/g, appointment.Child.Name || "");
            emailBody = emailBody.replace(/\. he/g, ". He");
            emailBody = emailBody.replace(/\. his/g, ". His");
            emailBody = emailBody.replace(/\. she/g, ". She");
            emailBody = emailBody.replace(/\. her/g, ". Her");

            emailBodyList.push(this.visitInstructions(appointment, emailBody));
          });
          break;

        case "Introduction":
          this.appointments.forEach((appointment) => {
            emailBodyList.push(appointment.Study.Description || "");
          });
          break;

        case "Follow-up":
          if (this.reengagement) {
            this.appointments.forEach((appointment) => {
              emailBodyList.push(appointment.Study.Description || "");
            });
            emailBodyList.push("<p>If you would like to take part, please reply to this email with some days and times that work for you. We will do our best to find a time that suits you and " + this.childNames() + ".</p>");
          }
          break;

        case "ThankYou":
          this.appointments.forEach((appointment) => {
            if (appointment.Study.FollowUPEmailSnippet && appointment.Study.FollowUPEmailSnippet !== "") {
              let emailBody = appointment.Study.FollowUPEmailSnippet;

              if (appointment.Child.Sex === "F") {
                emailBody = emailBody.replace(/\${{he\/she}}/g, "she");
                emailBody = emailBody.replace(/\${{his\/her}}/g, "her");
                emailBody = emailBody.replace(/\${{him\/her}}/g, "her");
              } else {
                emailBody = emailBody.replace(/\${{he\/she}}/g, "he");
                emailBody = emailBody.replace(/\${{his\/her}}/g, "his");
                emailBody = emailBody.replace(/\${{him\/her}}/g, "him");
              }

              emailBody = emailBody.replace(/\${{childName}}/g, appointment.Child.Name || "");
              emailBody = emailBody.replace(/\. he/g, ". He");
              emailBody = emailBody.replace(/\. his/g, ". His");
              emailBody = emailBody.replace(/\. she/g, ". She");
              emailBody = emailBody.replace(/\. her/g, ". Her");

              emailBodyList.push(emailBody);
            }
          });
          break;
      }

      const hasOnline = this.appointments?.some(a => a.Study?.StudyType === "Online");
      const mixed = hasOnline && this.appointments.some(a => a.Study?.StudyType !== "Online");
      if (this.emailType === "Introduction" || (!mixed && ["Confirmation", "ScheduleUpdate"].includes(this.emailType))) {
        this.labelStudyDescriptions(emailBodyList);
      } else if (this.emailType === "Follow-up" && this.reengagement && emailBodyList.length > 1) {
        // Label the descriptions, not the closing paragraph after them.
        const closing = emailBodyList.pop();
        this.labelStudyDescriptions(emailBodyList, "Here is the information about the study again:");
        emailBodyList.push(closing);
      }

      if (this.emailType === "Reminder" && hasOnline) {
        emailBodyList.push("<p>If your study uses Zoom, you can download Zoom for your computer here: <a href='https://zoom.us/download'>Download Link</a></p><p><a href='https://mcmasteru365-my.sharepoint.com/:p:/g/personal/xiaon8_mcmaster_ca/EdhORdZeCwlPn-X54WquFz8Boegr1YpaNy9mzlW_wJ8ZjQ?e=hvDNGr'>CLICK HERE</a> to learn a few tips to setup online study with your child.</p>");
      }
      studyInfo = emailBodyList.join("");
      return studyInfo;
    },

    // Put a heading above each study description (one appointment: one heading).
    labelStudyDescriptions(emailBodyList, singleHeading = "Here is what this study is about:") {
      if (this.appointments.length > 1) {
        const childNames = this.appointments.map(appointment => appointment.FK_Child);
        const isChildUnique = Array.from(new Set(childNames));

        if (isChildUnique.length === 1) {
          emailBodyList.forEach((emailBody, index) => {
            if (index === 0) emailBodyList[index] = "<p><strong>Here is a brief introduction of the first study:</strong></p>" + emailBodyList[index];
            else if (index === 1) emailBodyList[index] = "<p><strong>The second study is about:</strong></p>" + emailBodyList[index];
            else if (index === 2) emailBodyList[index] = "<p><strong>The last study is about:</strong></p>" + emailBodyList[index];
          });
        } else {
          emailBodyList.forEach((emailBody, index) => {
            if (index <= 2 && this.appointments[index].Child && this.appointments[index].Child.Name) {
                let firstName = this.appointments[index].Child.Name.split(" ")[0];
                emailBodyList[index] = "<p><strong>Here is what " + firstName + " will do:</strong></p>" + emailBodyList[index];
            }
          });
        }
      } else {
        emailBodyList.unshift("<p><strong>" + singleHeading + "</strong></p>");
      }
    },

    experimenterEmails() {
      let emails = [];
      if (this.appointments) {
        this.appointments.forEach((appointment) => {
          if (appointment.PrimaryExperimenter) {
            appointment.PrimaryExperimenter.forEach((experimenter) => {
              emails.push(experimenter.Name + " <" + experimenter.Email + ">");
            });
          }
          if (appointment.SecondaryExperimenter) {
            appointment.SecondaryExperimenter.forEach((experimenter) => {
              emails.push(experimenter.Name + " <" + experimenter.Email + ">");
            });
          }
        });
      }
      return emails.join(", ");
    },

    async previewEmail() {
      this.emailPreviewLoading = true;
      try {
        await this.openingPending;
        await this.conversationPending;
        const revision = ++this.revisionRequest;
        const { data } = await email.preview(this.outgoingEmail());
        if (revision !== this.revisionRequest) return;
        this.applyConversation(data.conversation);
        if (this.needsRebuild) return;
        this.needsPreview = false;
        this.previewWarning = data.warning || "";
        this.emailPreviewHtml = data.htmlBody;
        this.emailPreviewOpen = true;
      } catch (error) {
        this.$refs.confirmD.open('Preview unavailable', ['INVALID_OFFER', 'INVALID_SELECTION'].includes(error.code) ? error.message
          : ['OFFER_CHANGED', 'VISIT_NOT_CONFIRMED'].includes(error.response?.data?.code) ? error.response.data.error
          : 'Unable to load the email preview. Please try again.', { color: 'error', noconfirm: true });
      } finally {
        this.emailPreviewLoading = false;
      }
    },

    outgoingEmail() {
      if (!selectionIsSaved(this.scheduleId, this.appointments)) {
        throw Object.assign(new Error("Reopen this schedule to reload its saved appointments before emailing."), { code: "INVALID_SELECTION" });
      }
      let formattedEmail = this.emailBody;
      // The server fills the placeholder from the saved offer; the editor only shows a copy.
      if (this.offerBlock && formattedEmail.split(offerMarker).length !== 2) {
        throw Object.assign(new Error("Review the offer and insert it once before continuing."), { code: "INVALID_OFFER" });
      }
      formattedEmail = formattedEmail.replace(/<p>/g, "<p style='margin: 0 0 1em 0; padding: 0; font-size: 12pt;'>");

      const [studyLabel, gmailLabels] = this.studyLabels(this.appointments);

      formattedEmail = formattedEmail + studyLabel;

      return {
        to: this.familyInfo.NamePrimary + " <" + this.emailAddress + ">",
        subject: this.emailSubject,
        body: formattedEmail,
        labelNames: gmailLabels,
        scheduleId: this.scheduleId,
        emailType: this.emailType,
        conversationToken: this.conversation?.token,
        operationId: this.operationId,
        ...(this.emailType === "Introduction" && this.hasPersonalOpening() ? { personalOpening: true } : {}),
        ...(this.restartConversation ? { restartConversation: true } : {}),
        appointmentIds: this.appointments.map(appointment => appointment.id),
        ...((this.emailType === "TimeOffer" || this.offerBlock) && this.timeOffer?.id ? {
          timeOfferId: this.timeOffer.id,
        } : {}),
        ...(["Confirmation", "ScheduleUpdate", "Reminder"].includes(this.emailType) && this.draftTime ? {
          appointment: {
            time: this.draftTime,
            studies: this.appointments.map(appointment => appointment.Study?.StudyName).filter(Boolean),
            children: this.appointments.map(appointment => appointment.Child?.Name?.split(" ")[0]).filter(Boolean),
            online: this.appointments.length > 0 && this.appointments.every(appointment => appointment.Study?.StudyType === "Online"),
          },
        } : {}),
      };

    },

    async sendEmail() {
      try {
        // Send the draft exactly as shown: a personal opening still loading is cancelled, not awaited.
        this.cancelPersonalOpening();
        // The conversation answer decides the subject, so wait for it rather than send without its token.
        await this.conversationPending;
        if (!this.conversation?.token) await this.refreshConversation();
        if (this.needsRebuild || this.needsPreview || !this.conversation?.token) {
          if (!this.needsRebuild) this.needsPreview = true;
          return false;
        }
        const draft = this.outgoingEmail();
        try {
          await email.send(draft);
        } catch (error) {
          if (error.response?.data?.code !== "OPENING_CONFLICT") throw error;
          if (!window.confirm(error.response.data.error)) return false;
          await email.send({ ...draft, confirmOpeningConflict: true });
        }

        if (this.emailUpdate) {
          let editedFamilyInfo = JSON.parse(JSON.stringify(this.familyInfo));
          editedFamilyInfo.UpdatedBy = this.store.userID;
          try {
            await family.update(editedFamilyInfo);
            this.emailUpdate = false;
          } catch {
            await this.$refs.confirmD.open('Email sent', 'The family record could not be updated. Save the address separately. The email was already sent.', { color: 'warning', noconfirm: true });
          }
        }
        
        return true; // Used by parent to know it succeeded
      } catch (error) {
        console.error(error);
        const code = error.response?.data?.code;
        // The booking, offer or conversation moved on: show the new state before anything can be sent.
        if (["PREVIEW_STALE", "PREVIEW_REQUIRED", "SUBJECT_LOCKED", "MAILBOX_CHANGED"].includes(code)) {
          this.needsPreview = true;
          await this.refreshConversation();
        }
        const message = ["INVALID_OFFER", "INVALID_SELECTION"].includes(error.code) ? error.message
          : ["EMAIL_ACCEPTANCE_UNCERTAIN", "OFFER_CHANGED"].includes(code) || (error.response?.status < 500 && error.response?.data?.error)
          ? error.response.data.error
          : 'Email delivery could not be confirmed. Check Sent mail before trying again.';
        this.$refs.confirmD.open('Email Error', message, { color: 'error', noconfirm: true });
        return false;
      }
    },

    studyLabels(appointments) {
      let labels = [];
      const gmailLabels = [];

      if (appointments) {
        appointments.forEach((appointment) => {
          if (appointment.Study && appointment.Study.StudyName) {
            labels.push("#%#" + appointment.Study.StudyName + "#%#");
            gmailLabels.push(appointment.Study.StudyName);
          }
        });
      }

      const studyLabel = "<br><br><div style='opacity: 0'>" + labels.join('; ') + "</div>";
      return [studyLabel, gmailLabels];
    }
  },
  computed: {
    draftTime() {
      return this.replacementTime || this.appointmentTime;
    },
    canRebuild() {
      return this.draftSelection === this.conversation?.selectionRevision && visitEmail(this.emailType) && this.conversation?.status === "Confirmed" &&
        !this.conversation.completed && Boolean(this.conversation.appointmentTime);
    },
    canChangeSubject() {
      return canSuggestSubject(this.conversation, this.conversationPending);
    },
    conversationNote() {
      const info = this.conversation;
      if (!info) return "";
      if (info.mode === "busy") return "Another email in this conversation is still being sent. Check Sent mail, then try again in a few minutes.";
      if (info.mode === "anchor-pending") return "Gmail accepted the previous email. Its message details still need verification before the next send.";
      if (info.flag === "thread-mismatch") return "Gmail separated the last message. This email will start a new conversation.";
      if (info.locked) return "The subject stays the same to help keep related messages together in the family's inbox.";
      if (this.restartConversation) return "This email will start a new conversation with its own subject.";
      return "";
    },
    defaultIntroductionSubject() {
      return "An eligible study for " + this.childNames();
    },
    introductionSubjectChoices() {
      const choices = [{ title: "System default: " + this.defaultIntroductionSubject, value: this.defaultIntroductionSubject }];
      const seen = new Set();
      for (const appointment of this.appointments || []) {
        const study = appointment.Study || {};
        const subject = typeof study.IntroductionEmailSubject === "string" ? study.IntroductionEmailSubject.trim() : "";
        const key = appointment.FK_Study ?? study.id ?? study.StudyName;
        if (subject && !seen.has(key)) {
          seen.add(key);
          choices.push({ title: (study.StudyName || "Study") + ": " + subject, value: subject });
        }
      }
      return choices;
    },
    canPersonalize() {
      return canUseAi("email", this.familyInfo) &&
        ["Introduction", "Follow-up", "ThankYou"].includes(this.emailType) &&
        this.appointments.length > 0;
    },
    offerBlock() {
      if (!["Reschedule", "noShowReminder", "TimeOffer"].includes(this.emailType) || !this.timeOffer?.replyHtml) return "";
      return DOMPurify.sanitize(this.timeOffer.replyHtml, {
        ALLOWED_TAGS: ["p", "strong", "ul", "li", "a"], ALLOWED_ATTR: ["href", "style"],
      });
    },
    canPolish() {
      return canUseAi("email", this.familyInfo) &&
        !this.offerBlock && this.appointments.length > 0 &&
        Boolean(this.emailBody && this.emailBody.trim());
    },
    hasAiResults() {
      return Boolean(
        this.polishError ||
          this.polishDraft ||
          this.personalizationError ||
          this.personalizationDraft
      );
    },
    sanitizedPolishedBody() {
      if (!this.polishDraft?.polishedBody) return "";
      return DOMPurify.sanitize(this.polishDraft.polishedBody, {
        ALLOWED_TAGS: POLISH_ALLOWED_TAGS,
        ALLOWED_ATTR: POLISH_ALLOWED_ATTR,
      });
    },
  },
  watch: {
    offerBlock(html, oldHtml) {
      if (!this.dialog || !["Reschedule", "noShowReminder"].includes(this.emailType)) return;
      this.resetPolish();
      if (html) this.insertRescheduleBlock();
      else if (oldHtml) this.emailBody = this.emailBody.replaceAll(offerMarker,
        this.replacedRequest ? "<p>" + availabilityRequest + "</p>" : "");
    },
    dialog(val) {
      if (val) {
        refreshAiStatus();
        this.initializeEmail();
      } else {
        this.emailBody = "";
        this.emailSubject = "";
        this.conversation = null;
        this.conversationPending = null;
        this.revisionRequest++;
        this.draftBooking = null;
        this.draftSelection = null;
        this.replacementTime = null;
        this.needsRebuild = false;
        this.needsPreview = false;
        this.restartConversation = false;
        this.resetPersonalOpening();
        this.resetPersonalization();
        this.resetPolish();
      }
    },
    emailType(val, previous) {
      if (val && this.dialog) {
        if (!this.conversation) this.needsRebuild = false;
        // A newly generated visit draft includes saved card inputs in its selection revision.
        if (visitEmail(val) !== visitEmail(previous)) this.draftSelection = null;
        this.initializeEmail();
      } else {
        this.emailBody = "";
        this.emailSubject = "";
        this.resetPersonalOpening();
        this.resetPersonalization();
        this.resetPolish();
      }
    },
    "timeOffer.id"() {
      this.refreshConversation();
    },
    familyInfo(newVal) {
      if (newVal && newVal.Email) {
        this.emailAddress = newVal.Email;
        this.refreshConversation();
      }
    }
  },
  mounted() {
    refreshAiStatus();
    // The recipient decides whether the conversation continues, so set it before asking.
    if (this.familyInfo && this.familyInfo.Email) {
      this.emailAddress = this.familyInfo.Email;
    }

    if (this.dialog) {
      this.initializeEmail();
    } else {
      this.emailBody = "";
      this.emailSubject = "";
    }
  }
};
</script>

<style>
/* Email compose container */
.email-compose {
  display: flex;
  flex-direction: column;
  gap: 0;
  height: 100%;
  min-height: 0;
}

.email-compose > * {
  flex-shrink: 0;
}

.email-editor-area {
  position: relative;
  flex: 1 1 auto !important;
  min-height: 160px;
  display: flex;
  flex-direction: column;
}

.ai-fab-group {
  position: absolute;
  right: 28px;
  bottom: 14px;
  display: flex;
  gap: 8px;
  z-index: 5;
}

.ai-float-panel {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 56px;
  max-width: 560px;
  margin-left: auto;
  max-height: min(340px, 60%);
  overflow-y: auto;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.18);
  z-index: 6;
}

.ai-float-close {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 1;
}

.ai-personalization-actions,
.ai-personalization-card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ai-personalization-card {
  padding: 12px;
  background: #fff;
}

.ai-personalization-label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #1e40af;
  font-size: 0.78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.ai-personalization-text {
  margin: 10px 0 6px;
  color: #1e293b;
}

.ai-subject-suggestion {
  margin: 0 0 10px;
  color: #64748b;
  font-size: 0.85rem;
}

.ai-polish-preview {
  margin: 10px 0;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px dashed #cbd5e1;
  border-radius: 6px;
  color: #1e293b;
  font-size: 0.9rem;
  line-height: 1.5;
  max-height: 180px;
  overflow-y: auto;
}

.ai-polish-preview p {
  margin: 0 0 0.75em 0;
}

/* Header section (TO / SUBJECT) */
.email-header {
  border: 1px solid rgba(var(--v-border-color), 0.12);
  border-radius: 8px 8px 0 0;
  background: rgba(var(--v-theme-surface), 1);
  overflow: hidden;
}

.email-field {
  display: flex;
  align-items: center;
  padding: 4px 16px;
  min-height: 44px;
}

.email-field-label {
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: rgba(var(--v-theme-on-surface), 0.45);
  min-width: 64px;
  flex-shrink: 0;
  user-select: none;
}

.email-field-input {
  flex: 1;
}

.email-field-input .v-field__input {
  font-size: 0.875rem;
  padding: 4px 0 !important;
  min-height: 32px !important;
}

/* Editor wrapper */
.email-body-wrapper {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(var(--v-border-color), 0.12);
  border-top: none;
  border-radius: 0 0 8px 8px;
  overflow: hidden;
}

/* RichTextEditor overrides for email compose */
.email-body-wrapper .rich-text-editor {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: none !important;
  border-radius: 0 0 8px 8px !important;
}

.email-body-wrapper .editor-toolbar {
  border-top: 1px solid rgba(var(--v-border-color), 0.08);
}

.email-body-wrapper .editor-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.email-body-wrapper .editor-content .tiptap {
  height: 100%;
  min-height: 0;
  max-height: none;
  overflow-y: auto;
}

/* Prefix styling override */
.email-field .v-field__prepend-inner {
  display: none;
}
</style>
