<template>
  <v-data-table hide-default-footer :items-per-page="-1" fixed-header density="compact" mobile-breakpoint="sm"
    no-data-text="No participation records for this family."
    :headers="headers" :items="Appointments || []" class="participation-table" height="450px">
    <template #item.Schedule.AppointmentTime="{ item }">
      <div class="study-time">
        <DateDisplay :date="item.Schedule?.AppointmentTime" format="long" :status="item.Schedule?.Status" compact />
      </div>
    </template>

    <template #item.Child.Name="{ item }">
      <div>
        <strong class="record-name">
          {{ item.Child?.Name || 'Child name unavailable' }}
          <span v-if="item.Child?.IdWithinFamily" title="Child index within family">({{ item.Child.IdWithinFamily }})</span>
        </strong>
        <div v-if="item.Child?.DoB && item.Schedule?.AppointmentTime" class="record-secondary">
          <AgeByParticipation :item="item" />
        </div>
      </div>
    </template>

    <template #item.Study.StudyName="{ item }">
      <div>
        <strong class="record-name study-name">{{ item.Study?.StudyName || 'Study name unavailable' }}</strong>
        <div v-if="item.Study?.Lab?.LabName" class="record-secondary">{{ item.Study.Lab.LabName }}</div>
        <div v-if="item.PrimaryExperimenter?.[0]?.Name" class="record-secondary">
          <strong>E1:</strong> {{ item.PrimaryExperimenter[0].Name }}
        </div>
      </div>
    </template>

    <template #item.Schedule.Status="{ item }">
      <v-chip v-if="item.Schedule?.Status" :color="getColor(item.Schedule.Status, item.Schedule.Completed)"
        variant="tonal" class="font-weight-bold" size="small">
        {{
          item.Schedule.Status === "Confirmed" && (item.Schedule.Completed === true || item.Schedule.Completed === 1)
            ? "Completed"
            : item.Schedule.Status
        }}
      </v-chip>
    </template>

    <template #item.Schedule.updatedAt="{ item }">
      <div class="record-secondary">
        <DateDisplay v-if="item.Schedule?.updatedAt" :date="item.Schedule.updatedAt" format="short" compact />
      </div>
    </template>
  </v-data-table>
</template>

<script>
import DateDisplay from "@/components/DateDisplay.vue";
import AgeByParticipation from "@/components/AgeByParticipation.vue";

export default {
  name: "AppointmentTableBrief",
  components: {
    DateDisplay,
    AgeByParticipation,
  },
  props: {
    Appointments: {
      type: Array,
      default: () => []
    },
    family: {
      type: Object,
      default: () => ({})
    },
  },
  methods: {
    getColor(status, completed) {
      switch (status) {
        case "Completed":
          return "#002B4D"; // very dark blue
        case "Confirmed":
          return completed ? "#002B4D" : "#004D8C"; // dark blue
        case "TBD":
          return "#003D33"; // dark teal
        case "Rescheduling":
          return "#424900"; // dark olive
        case "No Show":
          return "#8C2900"; // dark burnt orange
        case "Cancelled":
          return "#941F00"; // dark rust red
        case "Rejected":
          return "#1C272C"; // очень dark grey-blue
        default:
          return "#263238"; // dark grey fallback
      }
    },
  },
  computed: {
    headers() {
      return [
        { title: "Study Time", key: "Schedule.AppointmentTime", width: "8.5rem" },
        { title: "Child", key: "Child.Name", width: "9rem" },
        { title: "Study", key: "Study.StudyName" },
        { title: "Status", key: "Schedule.Status", width: "7.5rem" },
        { title: "Updated", key: "Schedule.updatedAt", width: "7rem" }
      ];
    }
  }
};
</script>

<style scoped>
.participation-table {
  --schedule-muted: #4b5e74;
  color: #17283e;
}

.participation-table :deep(table) {
  min-width: 40rem;
  table-layout: fixed;
}

.participation-table :deep(.v-data-table__tr > td) {
  padding-block: 0.625rem;
  vertical-align: middle;
  overflow-wrap: anywhere;
  border-bottom: 1px solid #dce5ef;
}

.study-time {
  padding-inline-start: 0.625rem;
  border-inline-start: 2px solid #dce5ef;
}

.record-name {
  display: block;
  font-size: 1rem;
  line-height: 1.25;
}

.study-name {
  color: rgb(var(--v-theme-primary));
}

.record-secondary {
  font-size: 0.8125rem;
  color: var(--schedule-muted);
}

@media (max-width: 599px) {
  .participation-table :deep(table) {
    min-width: 0;
  }

  .participation-table :deep(.v-data-table__tr--mobile > td) {
    grid-template-columns: minmax(0, 5rem) minmax(0, 1fr);
    padding-block: 0.375rem;
  }

  .participation-table :deep(.v-data-table__td-value) {
    text-align: start;
  }
}
</style>
