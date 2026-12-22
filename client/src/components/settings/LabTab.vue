<template>
  <ConfirmDlg ref="confirmD" />

  <v-row>
    <v-col cols="12" md="6">
      <SettingsCard title="Lab Profile" icon="mdi-card-account-details-outline">
        <template #actions>
          <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-pencil-outline" :disabled="!canManageLab" @click="editLabInfo">Edit</v-btn>
        </template>
        <dl class="profile text-body-2">
          <template v-for="row in profileRows" :key="row.label">
            <dt class="text-medium-emphasis">{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </template>
        </dl>
      </SettingsCard>
    </v-col>

    <v-col cols="12" md="6">
      <SettingsCard title="Lab Email Account" icon="mdi-email-outline">
        <template #actions>
          <v-chip v-if="store.labEmailStatus" size="x-small" variant="tonal" color="success">
            <v-icon start size="12">mdi-check-circle</v-icon>Connected
          </v-chip>
          <v-chip v-else size="x-small" variant="tonal" color="error">Not set up</v-chip>
        </template>
        <p class="text-body-2 mb-3 text-muted">
          Follow this
          <a href="https://mcmasteru365-my.sharepoint.com/:p:/g/personal/xiaon8_mcmaster_ca/ERk1uev-LENDrca6aWXwSqYBAn1J1OEsJ3tNjPkbpvcwtA?e=Gz73ZK" target="_blank" class="font-weight-bold">instruction</a>
          to link your lab's Google Workspace.
        </p>
        <v-text-field hide-details label="Associated lab email" :model-value="labEmail" readonly placeholder="No email is set up"
          variant="outlined" density="compact" prepend-inner-icon="mdi-email-outline" class="mb-3" bg-color="textbackground" />
        <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-google" :disabled="!canManageLab" @click="$emit('connect-google')">Setup Google Account</v-btn>
      </SettingsCard>
    </v-col>

    <v-col cols="12" lg="8">
      <SettingsCard title="Testing Rooms" icon="mdi-door-open">
        <template #actions>
          <v-chip v-if="testingRooms.length" size="x-small" variant="tonal" color="primary">{{ testingRooms.length }}</v-chip>
        </template>
        <TestingRooms v-if="store.labEmailStatus" :testingRooms="testingRooms" :labId="store.lab" @testingRoomsUpdated="testingRooms = $event" />
        <p v-else class="text-body-2 text-muted">Connect the lab email account to manage testing rooms.</p>
      </SettingsCard>
    </v-col>

    <v-col cols="12" lg="4">
      <SettingsCard title="Import Participants" icon="mdi-upload-outline">
        <p class="text-body-2 mb-3 text-muted">
          Use this
          <a href="https://mcmasteru365-my.sharepoint.com/:x:/g/personal/xiaon8_mcmaster_ca/EeFyaQJH4H9Imh_JzXojHeIBMCzy0mAj9DaezEQK0Ri5iQ?e=8jJIrM" target="_blank" class="font-weight-bold">spreadsheet</a>
          as a template to upload multiple participants at once. Ensure DoB is formatted as <b>DD/MM/YYYY</b>.
        </p>
        <v-file-input v-model="inputFile" accept=".xlsx, .csv" label="Select import file" variant="outlined" density="compact"
          prepend-inner-icon="mdi-file-excel-outline" prepend-icon="" :disabled="!canImport" @update:model-value="selectFile" />
        <div class="d-flex justify-end">
          <v-btn color="#F59E0B" class="text-white font-weight-bold" variant="flat" prepend-icon="mdi-cloud-upload"
            :disabled="!inputFile" :loading="loadingStatus" @click="batchImport">Upload Data</v-btn>
        </div>
      </SettingsCard>
    </v-col>
  </v-row>

  <v-dialog v-model="dialogImport" max-width="800px" persistent>
    <v-card class="ds-card" variant="flat">
      <v-card-title class="py-4 ds-header-gradient">
        <span class="text-h6 font-weight-bold" style="font-family: var(--ds-font-family-heading)">Import Results</span>
      </v-card-title>
      <v-card-text class="pt-6">
        <div v-html="importReport" class="text-body-1" style="line-height: 1.6"></div>
      </v-card-text>
      <v-card-actions class="px-6 pb-6">
        <v-spacer />
        <v-btn color="primary" variant="flat" @click="dialogImport = false">Acknowledge</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="dialogEditLab" max-width="800px" persistent scrollable>
    <v-card class="ds-card" variant="flat">
      <v-card-title class="d-flex justify-space-between align-center py-4 ds-header-gradient">
        <span class="text-h6 font-weight-bold" style="font-family: var(--ds-font-family-heading)">Update Lab Profile</span>
        <v-btn icon="mdi-close" variant="text" density="comfortable" :disabled="requestInProgress" @click="dialogEditLab = false" />
      </v-card-title>
      <v-divider />
      <v-card-text class="pt-6 pb-2" style="max-height: 70vh">
        <v-form ref="formEdit">
          <v-row dense>
            <v-col cols="12" md="4">
              <v-text-field v-model="editedLab.LabName" label="Lab Name *" variant="outlined" density="compact" :rules="[(v) => !!v || 'Lab Name is required']" />
            </v-col>
            <v-col cols="12" md="8">
              <v-text-field v-model="editedLab.Location" label="Physical Location" variant="outlined" density="compact" />
            </v-col>
            <v-col cols="12">
              <v-text-field v-model="editedLab.ZoomLink" label="Default Zoom Link (Online Studies)" variant="outlined" density="compact" />
            </v-col>
            <v-col cols="12" md="6">
              <v-select v-model="editedLab.Timezone" :items="timezoneOptions" label="Lab Timezone" variant="outlined" density="compact" clearable placeholder="Inherit General TZ" />
            </v-col>
          </v-row>
        </v-form>
      </v-card-text>
      <v-card-actions class="px-6 pb-6 pt-0">
        <v-spacer />
        <v-btn color="grey-darken-1" variant="text" :disabled="requestInProgress" @click="dialogEditLab = false">Cancel</v-btn>
        <v-btn color="primary" variant="flat" prepend-icon="mdi-content-save" :loading="requestInProgress" @click="saveEditLab">Save Changes</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import moment from "moment";
import lab from "@/services/lab";
import family from "@/services/family";
import timezones from "@/constants/timezones";
import SettingsCard from "@/components/settings/SettingsCard.vue";
import TestingRooms from "@/components/testingRooms.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import { useMainStore } from "@/stores/mainStore";

export default {
  name: "SettingsLabTab",
  components: { SettingsCard, TestingRooms, ConfirmDlg },
  props: {
    labEmail: { type: String, default: "" },
    canManageLab: Boolean,
  },
  emits: ["connect-google"],
  setup() {
    return { store: useMainStore() };
  },
  data() {
    return {
      timezoneOptions: timezones,
      testingRooms: this.store.testingRooms || [],
      inputFile: undefined,
      uploadFile: null,
      importReport: "",
      loadingStatus: false,
      dialogImport: false,
      dialogEditLab: false,
      editedLab: {},
      requestInProgress: false,
    };
  },
  computed: {
    canImport() {
      return ["Admin", "PI", "Lab manager"].includes(this.store.role);
    },
    profileRows() {
      return [
        { label: "Lab name", value: this.store.labName || "Not set" },
        { label: "Location", value: this.store.location || "Not set" },
        { label: "Zoom link", value: this.store.ZoomLink || "Not set" },
        { label: "Timezone", value: this.store.timeZone || "Inherits general timezone" },
      ];
    },
  },
  methods: {
    editLabInfo() {
      this.editedLab = {
        LabName: this.store.labName,
        Location: this.store.location,
        ZoomLink: this.store.ZoomLink,
        Timezone: this.store.timeZone,
      };
      this.dialogEditLab = true;
    },
    async saveEditLab() {
      const { valid } = await this.$refs.formEdit.validate();
      if (!valid) return;
      this.requestInProgress = true;
      try {
        await lab.update({ ...this.editedLab });
        this.store.setLabName(this.editedLab.LabName);
        this.store.setLocation(this.editedLab.Location);
        this.store.setZoomLink(this.editedLab.ZoomLink);
        this.store.setTimeZone(this.editedLab.Timezone);
        this.dialogEditLab = false;
        this.$refs.confirmD.open("Updated", "Lab information is updated!", { color: "success", noconfirm: true });
      } catch (error) {
        console.log(error);
        this.$refs.confirmD.open("Error", "Failed to update lab information.", { color: "error", noconfirm: true });
      }
      this.requestInProgress = false;
    },
    selectFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const XLSX = (await import("xlsx")).default || (await import("xlsx"));
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: "array" });
          const worksheet = workbook.Sheets[workbook.SheetNames[0]];
          const newParticipants = XLSX.utils.sheet_to_json(worksheet);
          newParticipants.forEach((participant) => {
            participant.DoB = moment(participant.DoB, "DD/MM/YYYY").toDate();
            if (!participant.Name)
              participant.Name = participant.Child_Last_Name
                ? participant.Child_First_Name + " " + participant.Child_Last_Name
                : participant.Child_First_Name;
            participant.Name = (participant.Name || "")
              .replace(/undefined /g, "")
              .replace(/ undefined/g, "");
            if (participant.Phone) participant.Phone = participant.Phone.replace(/-/g, "");
            if (participant.CellPhone) participant.CellPhone = participant.CellPhone.replace(/-/g, "");
            participant.Age = moment().diff(participant.DoB, "days");
            participant.DoB = moment(participant.DoB).format("YYYY-MM-DD");
          });
          this.uploadFile = newParticipants;
        } catch (err) {
          this.$refs.confirmD.open("Error", "Error parsing the file. Please ensure it is a valid .xlsx or .csv file.", { color: "error", noconfirm: true });
        }
      };
      reader.readAsArrayBuffer(file);
    },
    async batchImport() {
      if (this.uploadFile) {
        this.loadingStatus = true;
        try {
          const importResults = await family.batchImport(this.uploadFile);
          this.importReport = this.importOutput(importResults.data);
          this.dialogImport = true;
        } catch (error) {
          this.$refs.confirmD.open("Error", "Batch import failed. Please check the file format.", { color: "error", noconfirm: true });
        }
        this.uploadFile = null;
      }
      this.loadingStatus = false;
    },
    importOutput(importResults) {
      let alertText =
        "<strong>Please copy the following information for your record.</strong><br><strong>" +
        importResults.nOfAdded +
        "</strong> families were imported.<br>";
      if (importResults.doubleCheckList && importResults.doubleCheckList.length > 0) {
        alertText +=
          "<br><strong>Check if these families have duplicated child records. They probably just have twins.</strong><br>";
        importResults.doubleCheckList.forEach((fam) => {
          alertText +=
            " - <strong>Family ID</strong>: " + fam.FK_Family + ", <strong>Email</strong>: " + fam.Email + "<br>";
        });
      }
      if (importResults.nOfSkip > 0) {
        alertText +=
          "<br><strong>There are " +
          importResults.nOfSkip +
          " children not being imported because they are already in the database:</strong><br>";
        importResults.skipList.forEach((child) => {
          alertText +=
            " - <strong>Child name</strong>: " + child.Name +
            ", <strong>DoB</strong>: " + child.DoB +
            ", <strong>Family email</strong>: " + child.Email + "<br>";
        });
      }
      return alertText;
    },
  },
};
</script>

<style scoped>
.profile {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0;
}
.profile dd {
  overflow-wrap: anywhere;
}
</style>
