<template>
  <!-- Review one child for one study: history, outcome, remaining blockers,
       and the exception (grant or revoke). Shared by the Schedule page and,
       later, the Family page. Decisions are made by the server. -->
  <v-dialog :model-value="modelValue" @update:model-value="close" max-width="640" scrollable>
    <v-card v-if="candidate" class="ds-card" variant="flat">
      <v-card-title class="d-flex align-center py-4 ds-header-gradient">
        <v-icon class="mr-2">mdi-account-reactivate</v-icon>
        Revisit {{ firstName }} for {{ studyName }}
        <v-spacer></v-spacer>
        <v-btn icon="mdi-close" variant="text" density="comfortable" @click="close(false)"></v-btn>
      </v-card-title>

      <v-card-text class="pt-4">
        <div class="mb-4">
          <div class="text-subtitle-1 font-weight-bold">{{ candidate.child.Name || 'Child' }}</div>
          <div class="text-body-2 text-medium-emphasis">
            Parent: {{ candidate.family?.NamePrimary || '—' }} · Family ID {{ candidate.family?.id || '—' }}
          </div>
        </div>

        <div class="section-label">Family contact history</div>
        <v-table density="compact" class="mb-4">
          <tbody>
            <tr><td>Last recorded contact</td><td>{{ formatDate(lastContact) }}</td></tr>
            <tr><td>Contact log entries</td><td>{{ candidate.contactHistory?.contactCount ?? '—' }}</td></tr>
            <tr><td>Invitations closed with no response recorded</td><td>{{ candidate.contactHistory?.noResponseCount ?? '—' }}</td></tr>
          </tbody>
        </v-table>

        <div class="section-label">Earlier invitation</div>
        <v-table density="compact" class="mb-4">
          <tbody>
            <tr>
              <td class="text-medium-emphasis">Outcome</td>
              <td>
                <v-chip :color="outcomeColor(candidate.outcome)" size="small" variant="tonal">{{ candidate.label }}</v-chip>
              </td>
            </tr>
            <tr>
              <td class="text-medium-emphasis">Schedule created</td>
              <td>{{ formatDate(candidate.lastSchedule.createdAt) }}</td>
            </tr>
            <tr v-if="candidate.lastSchedule.AppointmentTime">
              <td class="text-medium-emphasis">Appointment time</td>
              <td>{{ formatDate(candidate.lastSchedule.AppointmentTime) }}</td>
            </tr>
            <tr v-if="candidate.autoClosed">
              <td class="text-medium-emphasis">Closed automatically</td>
              <td>{{ formatDate(candidate.lastSchedule.ClosedAt) }}, after no update</td>
            </tr>
            <tr v-else-if="candidate.lastSchedule.ClosedBy === 'staff'">
              <td class="text-medium-emphasis">Closed by staff</td>
              <td>{{ formatDate(candidate.lastSchedule.ClosedAt) }}</td>
            </tr>
          </tbody>
        </v-table>
        <p v-if="candidate.outcome === 'no-response'" class="text-caption text-medium-emphasis mb-4">
          “No response recorded” counts invitations that were still TBD when they closed automatically. A TBD invitation can include attempts where the family expressed interest.
        </p>
        <p v-else-if="candidate.outcome === 'unknown'" class="text-caption text-medium-emphasis mb-4">
          This schedule was closed before the database recorded how. It may have been a decline or an automatic closure.
        </p>

        <!-- Active exception: show it, and let any lab member revoke it -->
        <template v-if="approvalRequired && candidate.activeException && !candidate.blockers.length">
          <v-alert type="info" variant="tonal" density="compact" class="mb-2">
            Re-engagement is allowed until {{ formatDate(candidate.activeException.ExpiresAt) }}.
            <div class="text-body-2 mt-1"><strong>Reason:</strong> {{ candidate.activeException.Rationale }}</div>
          </v-alert>
        </template>

        <!-- Remaining blockers: granting is refused while any apply -->
        <template v-else-if="candidate.blockers.length > 0">
          <div class="section-label">Still not eligible</div>
          <v-alert type="warning" variant="tonal" density="compact" class="mb-2">
            Re-engagement can only be allowed while the child is eligible for this study.
            <ul class="mt-2 ml-4">
              <li v-for="blocker in candidate.blockers" :key="blocker">{{ blocker }}</li>
            </ul>
          </v-alert>
        </template>

        <!-- Grant -->
        <template v-else-if="approvalRequired && canApprove">
          <div class="section-label">Allow re-engagement</div>
          <v-form ref="form" @submit.prevent="allow(false)">
            <v-textarea
              v-model="rationale"
              label="Reason (required)"
              variant="outlined"
              rows="2"
              auto-grow
              counter="2000"
              :rules="[(v) => !!(v && v.trim()) || 'A reason is required', (v) => !v || v.length <= 2000 || 'At most 2000 characters']"
            ></v-textarea>
            <v-text-field
              v-model="expiresAt"
              type="date"
              label="Allowed until"
              variant="outlined"
              density="compact"
              :min="minExpiry"
              :max="maxExpiry"
              hint="Defaults to 30 days from today"
              persistent-hint
            ></v-text-field>
          </v-form>
          <p class="text-caption text-medium-emphasis mt-3 mb-0">
            This only allows one new appointment for this child and study. It does not send any message to the family.
          </p>
        </template>

        <v-alert v-else-if="approvalRequired" type="info" variant="tonal" density="compact">
          An Admin, PI, or Lab manager can allow re-engagement for this child.
        </v-alert>

        <p v-if="canProceed" class="text-caption text-medium-emphasis mt-2 mb-0">
          <strong>Add to recruitment list</strong> keeps the child available to anyone in the lab for 30 days and sends nothing.
          <strong>Direct book</strong> opens the schedule dialog now, where you can still cancel before anything is saved or sent.
        </p>

        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
      </v-card-text>

      <v-card-actions class="pa-4">
        <v-btn
          v-if="approvalRequired && candidate.activeException"
          color="error"
          variant="text"
          :loading="busy === 'revoke'"
          :disabled="!!busy"
          @click="revoke"
        >Revoke</v-btn>
        <v-spacer></v-spacer>
        <v-btn variant="text" @click="close(false)">Close</v-btn>
        <template v-if="canProceed">
          <v-btn
            color="primary"
            variant="text"
            :disabled="!!busy"
            :loading="busy === 'recruit'"
            @click="proceed(null)"
          >Add to recruitment list</v-btn>
          <v-menu location="top end">
            <template #activator="{ props }">
              <v-btn
                v-bind="props"
                color="primary"
                variant="flat"
                prepend-icon="mdi-calendar-plus"
                append-icon="mdi-menu-down"
                :disabled="!!busy"
                :loading="busy === 'book'"
              >Direct book</v-btn>
            </template>
            <v-list density="compact">
              <v-list-item prepend-icon="mdi-calendar" title="Pick a date and time"
                subtitle="The family agreed to come" @click="proceed('Confirmed')"></v-list-item>
              <v-list-item prepend-icon="mdi-email-outline" title="Follow up"
                subtitle="No update from the family yet: send a follow-up email with the study details" @click="proceed('Left a message')"></v-list-item>
            </v-list>
          </v-menu>
        </template>
        <v-btn
          v-if="approvalRequired && canApprove && !candidate.activeException && candidate.blockers.length === 0"
          color="primary"
          variant="text"
          :disabled="!!busy || !rationale.trim()"
          @click="allow(false)"
        >Approve</v-btn>
        <v-btn
          v-if="approvalRequired && canApprove && !candidate.activeException && candidate.blockers.length === 0"
          color="primary"
          variant="flat"
          :loading="busy === 'allow'"
          :disabled="!!busy || !rationale.trim()"
          @click="allow(true)"
        >Allow and add to recruitment list</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import moment from "moment-timezone";
import reengagementService from "@/services/reengagement";

const DEFAULT_EXPIRY_DAYS = 30;
const MAX_EXPIRY_DAYS = 365;

export default {
  name: "ReengagementReviewDialog",
  props: {
    modelValue: Boolean,
    // A row from GET /api/reengagement/candidates.
    candidate: Object,
    study: Object,
    canApprove: Boolean,
    approvalRequired: { type: Boolean, default: true },
  },
  emits: ["update:modelValue", "changed", "recruit"],
  data() {
    return {
      rationale: "",
      expiresAt: "",
      busy: null,
      error: "",
    };
  },
  computed: {
    // Eligible, and approved where the lab requires approval.
    canProceed() {
      return !!this.candidate && !this.candidate.blockers.length &&
        (!this.approvalRequired || !!this.candidate.activeException);
    },
    lastContact() {
      const dates = [this.candidate?.family?.LastContactDate, this.candidate?.contactHistory?.lastContact]
        .filter(Boolean);
      return dates.reduce((latest, date) => (!latest || moment(date).isAfter(moment(latest))) ? date : latest, null);
    },
    firstName() {
      return (this.candidate?.child?.Name || "this child").split(" ")[0];
    },
    studyName() {
      return this.study?.StudyName || "this study";
    },
    minExpiry() {
      return moment().add(1, "day").format("YYYY-MM-DD");
    },
    maxExpiry() {
      return moment().add(MAX_EXPIRY_DAYS, "days").format("YYYY-MM-DD");
    },
  },
  watch: {
    modelValue(open) {
      if (open) this.reset();
    },
  },
  methods: {
    reset() {
      this.rationale = "";
      this.expiresAt = moment().add(DEFAULT_EXPIRY_DAYS, "days").format("YYYY-MM-DD");
      this.busy = null;
      this.error = "";
    },
    close(value = false) {
      if (this.busy) return;
      this.$emit("update:modelValue", value);
    },
    formatDate(value) {
      return value ? moment(value).format("YYYY-MM-DD") : "Not recorded";
    },
    outcomeColor(outcome) {
      return { "no-response": "primary", declined: "error", unknown: "grey" }[outcome] || "secondary";
    },
    serverMessage(error) {
      return error.response?.data?.error?.message || error.response?.data?.message || "Something went wrong. Please try again.";
    },
    // Add to the recruitment list (response null) or book directly with a
    // parent response. Records direct re-engagement first when none is active.
    async proceed(response) {
      if (this.busy) return;
      let exception = this.candidate.activeException;
      if (!exception) {
        this.busy = response ? "book" : "recruit";
        this.error = "";
        try {
          const { data } = await reengagementService.create({
            childId: this.candidate.child.id,
            studyId: this.study.id,
            direct: true,
          });
          exception = data.exception;
        } catch (error) {
          this.error = this.serverMessage(error);
          this.busy = null;
          this.$emit("changed");
          return;
        }
        this.busy = null;
      }
      this.recruit(exception, response);
    },
    async allow(addToRecruitment) {
      if (this.busy || !this.rationale.trim()) return;
      const result = await this.$refs.form.validate();
      if (!result.valid || this.busy || !this.modelValue) return;
      this.busy = "allow";
      this.error = "";
      try {
        // End of the chosen day, in the user's time zone.
        const expiresAt = this.expiresAt ? moment(this.expiresAt, "YYYY-MM-DD").endOf("day").toISOString() : undefined;
        const { data } = await reengagementService.create({
          childId: this.candidate.child.id,
          studyId: this.study.id,
          rationale: this.rationale,
          expiresAt,
        });
        this.$emit("changed");
        this.busy = null;
        if (addToRecruitment) this.recruit(data.exception);
        else this.close(false);
      } catch (error) {
        this.error = this.serverMessage(error);
        this.busy = null;
      }
    },
    async revoke() {
      this.busy = "revoke";
      this.error = "";
      try {
        await reengagementService.revoke(this.candidate.activeException.id);
        this.$emit("changed");
        this.busy = null;
        this.close(false);
      } catch (error) {
        this.error = this.serverMessage(error);
        this.busy = null;
      }
    },
    recruit(exception, response = null) {
      this.$emit("recruit", {
        response,
        studyId: this.study.id,
        childId: this.candidate.child.id,
        familyId: this.candidate.family?.id,
        exception,
      });
      this.close(false);
    },
  },
};
</script>

<style scoped>
.section-label {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: rgba(0, 0, 0, 0.6);
  margin-bottom: 4px;
}
</style>
