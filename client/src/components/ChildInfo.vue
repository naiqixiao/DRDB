<template>
  <div>
    <v-row class="justify-center mx-0 mt-2">
      <v-col cols="11" v-for="(child, index) in sortedChildren" :key="child.id || index" style="padding-top: 4px;"
        :data-child-id="child.id || index" :data-child-name="child.Name ? child.Name.split(' ')[0] : 'Unknown'"
        :data-child-letter="child.IdWithinFamily">
        <v-card class="ds-card h-100 d-flex flex-column" variant="flat" style="position: relative; overflow: hidden">

          <v-card-title class="d-flex justify-space-between align-center ds-header-gradient py-3"
            style="position: relative; z-index: 1;">
            <div class="d-flex align-center">
              <v-icon color="primary" class="mr-2">
                {{ child.Sex === 'M' ? 'mdi-face-man' : (child.Sex === 'F' ? 'mdi-face-woman' : 'mdi-face-recognition')
                }}
              </v-icon>
              <span class="text-h6 font-weight-bold">{{ child.Name ? child.Name.split(' ')[0] : 'Unknown' }}</span>
            </div>
            <div class="d-flex align-center">
              <!-- Note indicator — shows amber note icon with tooltip when a note exists -->
              <v-tooltip v-if="child.Note" location="bottom" max-width="260">
                <template v-slot:activator="{ props }">
                  <v-icon v-bind="props" size="small" color="amber-darken-2" class="mr-1">mdi-note-text</v-icon>
                </template>
                <span style="white-space: pre-wrap;">{{ child.Note }}</span>
              </v-tooltip>
              <v-menu location="bottom end">
                <template v-slot:activator="{ props }">
                  <v-btn icon="mdi-dots-vertical" variant="text" size="small" v-bind="props"></v-btn>
                </template>
                <v-list density="compact">
                  <v-list-item @click="editChild(child, index)" prepend-icon="mdi-pencil" title="Edit"></v-list-item>
                  <v-list-item @click="deleteChild(child.id, index)" prepend-icon="mdi-delete" base-color="error"
                    title="Delete"></v-list-item>
                </v-list>
              </v-menu>
            </div>
          </v-card-title>

          <v-card-text class="pt-4 flex-grow-1" style="position: relative; z-index: 1;">
            <!-- Background IdWithinFamily Letter -->
            <div
              style="position: absolute; right: 10px; top: 10px; font-size: 100px; font-weight: 900; color: rgba(0,0,0,0.08); z-index: 0; line-height: 0.8; pointer-events: none; user-select: none;">
              {{ (child.IdWithinFamily || '') }}
            </div>
            <div class="d-flex justify-space-between mb-3">
              <div>
                <div class="text-caption text-muted">Age</div>
                <div class="font-weight-medium text-body-1">{{ childAge(child) }}</div>
              </div>
              <div class="text-right">
                <div class="text-caption text-muted">Born</div>
                <div class="font-weight-medium text-body-1">{{ child.DoB ? child.DoB.split("T")[0] : 'N/A' }}</div>
              </div>
            </div>

            <div class="d-flex flex-wrap gap-1 mt-2" style="gap: 4px;">
              <v-chip size="x-small" color="error" variant="flat" v-if="child.PrematureBirth">Premature</v-chip>
              <v-chip size="x-small" color="warning" variant="flat" v-if="child.ASD">ASD</v-chip>
              <v-chip size="x-small" color="warning" variant="flat" v-if="child.HearingLoss">Hearing Deficit</v-chip>
              <v-chip size="x-small" color="warning" variant="flat" v-if="child.VisionLoss">Vision Deficit</v-chip>
            </div>

            <!-- Participation Stats -->
            <div class="mt-3 pt-2" style="border-top: 1px solid #E2E8F0;">
              <v-chip v-if="childStats(child) > 0" size="x-small" variant="flat" color="#01579B" class="text-white font-weight-bold">
                <v-icon start size="x-small">mdi-check-circle</v-icon>
                {{ childStats(child) }} Completed
              </v-chip>
              <span v-else class="text-caption text-muted">
                <v-icon size="x-small" class="mr-1">mdi-information-outline</v-icon>
                No participation history
              </span>
            </div>
          </v-card-text>

          <v-card-actions class="pa-4 pt-0" style="position: relative; z-index: 1;">
            <v-btn block color="#F59E0B" variant="flat" class="text-white font-weight-bold"
              :disabled="!!bookedWithLab || potentialStudies(child).potentialStudyList.length < 1" @click.stop="Schedule(child, index)"
              prepend-icon="mdi-calendar-plus">
              Schedule Study
            </v-btn>
          </v-card-actions>
          <div v-if="bookedWithLab" class="px-4 pb-2 text-caption text-muted">
            Booked with {{ bookedWithLab }}. Check with that lab before scheduling.
          </div>

          <!-- Why can't this child be scheduled / which studies are excluded -->
          <div class="px-4 pb-3 flex-shrink-0" style="position: relative; z-index: 1;">
            <v-btn variant="text" size="x-small" color="primary" prepend-icon="mdi-help-circle-outline"
              @click.stop="toggleWhy(child.id)">
              {{ whyOpen[child.id] ? 'Hide' : 'Why isn\'t a study listed?' }}
            </v-btn>
            <div v-if="whyOpen[child.id]" class="text-caption mt-1" style="max-height: 200px; overflow-y: auto">
              <div v-if="ineligibilityList(child).length === 0">Eligible for every active study.</div>
              <div v-for="row in ineligibilityList(child)" :key="row.studyId">
                <strong>{{ row.studyName }}</strong>: {{ row.reasons.join('; ') }}
              </div>
            </div>
          </div>

        </v-card>
      </v-col>
    </v-row>

    <ConfirmDlg ref="confirmD" />

    <!-- Schedule Dialog -->
    <scheduleDialog ref="scheduleDialog" :dialog="dialogSchedule" :currentSchedule="currentSchedule"
      :parentResponse="response" :currentFamily="currentFamily" dialogType="schedule" scheduleType="create"
      @close-dialog="closeSchedule" @newAppointment="addAppointment"
      @deleteCurrentAppointment="deleteCurrentAppointment" @newSchedule="addSchedule" />

    <!-- Edit Child Dialog -->
    <v-dialog v-model="dialogChild" max-width="800px" persistent scrollable>
      <v-card class="ds-card" variant="flat">
        <v-card-title class="d-flex justify-space-between align-center py-4 ds-header-gradient">
          <span class="text-h6 font-weight-bold" style="font-family: var(--ds-font-family-heading)">
            {{ formTitle }}
          </span>
          <v-btn icon="mdi-close" variant="text" density="comfortable" @click="close"></v-btn>
        </v-card-title>

        <v-divider></v-divider>

        <v-card-text class="pt-6 pb-2" style="max-height: 70vh;">
          <v-alert v-if="childSaveError" type="error" variant="tonal" class="mb-4" role="alert">{{ childSaveError }}</v-alert>
          <v-form ref="formChild" v-model="validChild">
          <v-container class="px-0">
            
            <div class="mb-6">
              <div class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1">Basic Information</div>
              <v-row dense>
                <template v-for="(item, i) in $childInfo" :key="item.field">
                  <!-- Render Note as a full-width textarea on its own row -->
                  <v-col cols="12" v-if="item.field === 'Note'">
                    <v-textarea v-model="editedItem[item.field]" :label="item.label" variant="outlined" 
                      density="compact" hide-details class="mb-2" rows="3"></v-textarea>
                  </v-col>
                  
                  <!-- Render other fields normally using their specified widths -->
                  <v-col v-else cols="12" sm="6" :md="item.width || 4">
                    <v-select v-if="item.options && item.field === 'Sex'" v-model="editedItem[item.field]" :items="$Options[item.options]"
                      :label="item.label" :rules="[(value) => !!value || 'Sex is required.']" variant="outlined" density="compact" hide-details="auto" class="mb-2"></v-select>
                    <v-combobox v-else-if="item.options" v-model="editedItem[item.field]" :items="$Options[item.options]"
                      :label="item.label" variant="outlined" density="compact" hide-details class="mb-2"></v-combobox>
                    <v-checkbox v-else-if="item.type == 'checkbox'" v-model="editedItem[item.field]" :label="item.label"
                      density="compact" hide-details class="mb-2" color="primary"></v-checkbox>
                    <!-- DoB: text input + calendar picker -->
                    <template v-else-if="item.field === 'DoB'">
                      <v-menu v-model="dobMenuEdit" :close-on-content-click="false" location="bottom start">
                        <template v-slot:activator="{ props: menuProps }">
                          <v-text-field
                            v-model="editedItem.DoB"
                            :label="item.label"
                            :rules="$rules.dob"
                            variant="outlined"
                            density="compact"
                            hide-details="auto"
                            class="mb-2"
                            placeholder="YYYY-MM-DD"
                          >
                            <template v-slot:append-inner>
                              <v-icon v-bind="menuProps" style="cursor:pointer">mdi-calendar</v-icon>
                            </template>
                          </v-text-field>
                        </template>
                        <v-date-picker
                          v-model="dobPickerEditDate"
                          @update:model-value="onDobPickerEdit"
                          hide-header
                          show-adjacent-months
                        ></v-date-picker>
                      </v-menu>
                    </template>
                    <v-text-field v-else v-model="editedItem[item.field]" :label="item.label"
                      :rules="item.rules ? $rules[item.rules] : []"
                      variant="outlined" density="compact" hide-details="auto" class="mb-2"></v-text-field>
                  </v-col>
                </template>
              </v-row>
            </div>

            <div class="mb-4">
              <div class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1">Sensitive & Medical Info</div>
              <v-row dense>
                <template v-for="(item, i) in $childSensitiveInfo" :key="item.field">
                  
                  <v-col cols="12" v-if="item.field === 'Note'">
                    <v-textarea v-model="editedItem[item.field]" :label="item.label" variant="outlined" 
                      density="compact" hide-details class="mb-2" rows="3"></v-textarea>
                  </v-col>

                  <v-col v-else cols="12" sm="6" md="4">
                    <v-select v-if="item.options" v-model="editedItem[item.field]" :items="$Options[item.options]"
                      :label="item.label" variant="outlined" density="compact" hide-details class="mb-2"></v-select>
                    <v-checkbox v-else-if="!item.options && item.type !== 'text'" v-model="editedItem[item.field]" :label="item.label"
                      density="compact" hide-details class="mb-4" color="primary"></v-checkbox>
                    <v-text-field v-else v-model="editedItem[item.field]" :label="item.label" variant="outlined"
                      density="compact" hide-details class="mb-2"></v-text-field>
                  </v-col>
                </template>
              </v-row>
            </div>

          </v-container>
          </v-form>
        </v-card-text>

        <v-card-actions class="px-6 pb-6 pt-0">
          <v-spacer></v-spacer>
          <v-btn color="error" variant="text" @click="close">Cancel</v-btn>
          <v-btn color="primary" variant="flat" @click="save" :loading="savingChild" :disabled="savingChild" prepend-icon="mdi-content-save">Save Child</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

  </div>
</template>

<script>
import { isChildEligibleForStudy, explainIneligibility } from "@/assets/JS/studyEligibility";
import child from "@/services/child";
import studyService from "@/services/study";
// import schedule from "@/services/schedule";
// import calendar from "@/services/calendar";
import moment from "moment-timezone";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
// import login from "@/services/login";
import scheduleDialog from '@/components/scheduleDialog.vue';
import { childAge } from "@/assets/JS/displayFunctions.js";

import { useMainStore } from "@/stores/mainStore";

export default {
  setup() {
    const store = useMainStore();
    return { store };
  },
  components: {
    ConfirmDlg,
    scheduleDialog
  },
  props: {
    Children: Array,
    familyId: Number,
    currentFamily: Object,
    bookedWithLab: { type: String, default: "" }
  },
  data: () => ({
    dialogSchedule: false,
    whyOpen: {},
    response: "",
    currentSchedule: {},
    currentChild: {},
    editedIndex: -1,
    dialogChild: false,
    editedItem: {
      Name: "",
      Sex: "",
      DoB: "",
      Age: "",
      Note: ""
    },
    defaultItem: {
      Name: "",
      Sex: "",
      DoB: "",
      Age: "",
      Note: ""
    },
    validChild: true,
    savingChild: false,
    childSaveError: "",
    dobMenuEdit: false,
    dobPickerEditDate: null,
    // Mock global properties (replace with actual global properties or store if needed)
    // Assuming $childInfo and $childSensitiveInfo are available globally or need to be imported/defined.
    // For now I will assume they are available on the instance via app.config.globalProperties or mixin.
    // If not, I should define them here or import them.
    scheduleTemplate: {
      AppointmentTime: null,
      Status: "Confirmed",
      FK_Family: null,
      Note: "",
      summary: "",
      Appointments: [],
      ScheduledBy: null,
      location: null,
      description: "",
      Reminded: 0
    }

  }),

  computed: {
    formTitle() {
      return this.editedIndex === -1 ? "New Child" : "Edit Child";
    },
    sortedChildren() {
      if (!this.Children) return [];
      // By index letter (a, b, c…); children without one go last, by DoB.
      return [...this.Children].sort((a, b) => {
        const letterA = a.IdWithinFamily || "~";
        const letterB = b.IdWithinFamily || "~";
        if (letterA !== letterB) return letterA < letterB ? -1 : 1;
        if (!a.DoB || !b.DoB) return 0;
        return new Date(a.DoB) - new Date(b.DoB);
      });
    }
  },

  mounted() {
    // Keep the cached study list (used for the Schedule Study button) fresh.
    studyService.refreshStoreStudies();
  },

  methods: {
    childAge,

    toggleWhy(childId) {
      this.whyOpen = { ...this.whyOpen, [childId]: !this.whyOpen[childId] };
    },

    // Studies this child cannot be offered, with the reasons (age groups, history, rules, ...).
    ineligibilityList(child) {
      const history = new Set((child.Appointments || []).map((app) => Number(app.FK_Study)));
      const rows = [];
      (this.store.studies || []).forEach((study) => {
        if (study.Completed) return; // completed studies are never recruiting
        const reasons = [];
        if (history.has(Number(study.id))) reasons.push("Child already has an appointment for this study");
        reasons.push(...explainIneligibility(study, child, this.currentFamily));
        if (reasons.length) rows.push({ studyId: study.id, studyName: study.StudyName, reasons });
      });
      return rows;
    },

    childStats(child) {
      let completed = 0;
      if (!child.id || !this.currentFamily || !this.currentFamily.Schedules) return completed;

      this.currentFamily.Schedules.forEach(schedule => {
        if (!schedule.Appointments) return;
        if (schedule.Status === 'Confirmed' && schedule.Completed) {
          schedule.Appointments.forEach(app => {
            if (app.FK_Child === child.id) completed++;
          });
        }
      });

      return completed;
    },

    potentialStudies(child) {
      // Reuse logic from appointmentDetails or share it?
      // Ideally this logic should be centralized or imported again if duplicated.
      // For now, simple mock or limited check if store studies are available.
      // Or if appointmentDetails logic is needed here for the button disable state.

      if (!this.store.studies) return { potentialStudyList: [] };

      // Duplicate logic for potential studies check to enable/disable button.
      // Ideally refactor this into a utility or store getter.

      var eligibleStudies = [];

      this.store.studies.forEach((study) => {
        if (this.studyElegibility(study, child) && !study.Completed) {
          eligibleStudies.push(study.id);
        }
      });

      var uniquePreviousStudies = [];

      if (child.Appointments) {
        child.Appointments.forEach((appointment) => {
          uniquePreviousStudies.push(appointment.FK_Study);
        });
        uniquePreviousStudies = Array.from(new Set(uniquePreviousStudies));
      }

      var potentialStudies = eligibleStudies.filter(
        (study) => !uniquePreviousStudies.includes(study)
      );

      var potentialStudyList = this.store.studies.filter((study) =>
        potentialStudies.includes(study.id)
      );

      return {
        potentialStudyList: potentialStudyList
      };

    },

    studyElegibility(study, child) {
      return isChildEligibleForStudy(study, child, this.currentFamily);
    },

    editChild(item, index) {
      this.editedIndex = index;
      this.editedItem = Object.assign({}, item);
      // format DOB for date input
      if (this.editedItem.DoB) {
        this.editedItem.DoB = moment(this.editedItem.DoB).format("YYYY-MM-DD");
        this.dobPickerEditDate = new Date(this.editedItem.DoB + 'T12:00:00');
      } else {
        this.dobPickerEditDate = null;
      }
      this.dialogChild = true;
    },

    onDobPickerEdit(date) {
      if (!date) return;
      const d = new Date(date);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      this.editedItem.DoB = `${yyyy}-${mm}-${dd}`;
      this.dobMenuEdit = false;
    },

    addChild() {
      this.editedIndex = -1;
      this.childSaveError = "";
      this.editedItem = Object.assign({}, this.defaultItem);
      this.dobPickerEditDate = null;
      this.dialogChild = true;
    },

    async deleteChild(id, index) {
      if (
        await this.$refs.confirmD.open(
          "Confirmation",
          "Are you sure you want to delete this child?"
        )
      ) {
        try {
          await child.delete({ id: id });
          // Find by id, not sorted index, since template iterates sortedChildren
          const realIndex = this.Children.findIndex(c => c.id === id);
          if (realIndex > -1) {
            this.Children.splice(realIndex, 1);
          }
        } catch (error) {
          console.log(error);
        }
      }
    },

    close() {
      this.dialogChild = false;
      this.childSaveError = "";
      setTimeout(() => {
        this.editedItem = Object.assign({}, this.defaultItem);
        this.editedIndex = -1;
      }, 300);
    },

    async save() {
      if (this.savingChild) return;
      // Validate form before saving
      let validationResults = true;
      if (this.$refs.formChild) {
        const { valid } = await this.$refs.formChild.validate();
        validationResults = valid;
      }
      if (!validationResults) return;

      // Normalize DoB: zero-pad parts and convert empty/invalid to null
      this.editedItem.DoB = this.normalizeDob(this.editedItem.DoB);
      this.editedItem.Age = this.editedItem.DoB
        ? Math.floor((new Date() - new Date(this.editedItem.DoB)) / (24 * 3600 * 1000))
        : null;

      this.savingChild = true;
      this.childSaveError = "";
      try {
        if (this.editedIndex > -1) {
          await child.update(this.editedItem);
          const realIndex = this.Children.findIndex(c => c.id === this.editedItem.id);
          if (realIndex > -1) Object.assign(this.Children[realIndex], this.editedItem);
        } else {
          const newChildInfo = Object.assign({}, this.editedItem);
          newChildInfo.FK_Family = this.familyId;
          await child.create(newChildInfo);
          this.$emit('childAdded');
        }
        if (this.$refs.formChild) this.$refs.formChild.resetValidation();
        this.close();
      } catch (error) {
        console.error('Failed to save child:', error);
        this.childSaveError = 'Could not save the child. Please check your connection or contact an administrator before retrying.';
      } finally {
        this.savingChild = false;
      }
    },

    // Normalize DoB to strict YYYY-MM-DD with zero-padded month/day, or null if empty/invalid
    normalizeDob(dob) {
      if (!dob || String(dob).trim() === '') return null;
      const parts = String(dob).trim().split('-');
      if (parts.length !== 3) return null;
      const [y, m, d] = parts;
      const normalized = `${y.padStart(4, '0')}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
      return isNaN(new Date(normalized).getTime()) ? null : normalized;
    },

    Schedule(child, index) {
      this.currentChild = child;
      this.editedIndex = index; // This index is child index in Children array
      this.dialogSchedule = true;
      this.response = "Confirmed";
      this.currentSchedule = Object.assign({}, this.scheduleTemplate);
      // Initialize basic schedule structure
      this.currentSchedule.FK_Family = this.familyId;

      // Note: appointmentDetails and scheduleDialog expect Appointments array in currentSchedule
      this.currentSchedule.Appointments = [];
      this.currentSchedule.Appointments.push({
        FK_Child: child.id,
        Child: child,
        FK_Family: child.FK_Family,
        status: "Confirmed",
        PrimaryExperimenter: [],
        SecondaryExperimenter: []
      });
    },

    closeSchedule() {
      this.dialogSchedule = false;
    },

    addAppointment(appointment) {
      this.currentSchedule.Appointments.push(appointment);
    },

    deleteCurrentAppointment(index) {
      this.currentSchedule.Appointments.splice(index, 1);
    },

    addSchedule(schedule) {
      this.$emit("newSchedule", schedule);
    }
  }
};
</script>
