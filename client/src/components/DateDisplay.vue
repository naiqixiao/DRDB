<template>
  <div v-if="compact" class="compact-date">
    <template v-if="date">
      <div v-if="displayDate.formatedTime" class="compact-time">{{ displayDate.formatedTime }}</div>
      <div class="compact-day">
        <span v-if="showOriginal">Orig. </span>{{ displayDate.formatedDate }}
      </div>
    </template>
    <span v-else>Not available</span>
  </div>
  <v-container v-else-if="date" class="d-flex align-content-space-around flex-wrap">
    <div class="Time text-start w-100" v-html="DateFormat(date, format, status).formatedTime"></div>
    <div class="Date text-end w-100" v-html="DateFormat(date, format, status).formatedDate"></div>
  </v-container>
  <v-container v-else>Not available</v-container>
</template>

<script>
import moment from "moment-timezone";
import { useMainStore } from "@/stores/mainStore";

export default {
  name: "DateDisplay",
  setup() {
    const store = useMainStore();
    return { store };
  },
  props: {
    date: String,
    format: String,
    status: String,
    compact: Boolean,
  },
  computed: {
    showOriginal() {
      return this.format === "long" && this.status !== "Confirmed" && this.status !== "Completed";
    },
    displayDate() {
      return this.DateFormat(this.date, this.format, this.status, false);
    },
  },
  methods: {
    DateFormat(date, format, status, includeOriginal = true) {
      let formatedDate = "";
      let formatedTime = "";
      const tz = this.store.timeZone || "America/Toronto";

      switch (format) {
        case "long":
          if (moment(date).diff(moment(), "days") >= -60) {
            formatedDate = moment(date).tz(tz).format("MMM DD (ddd)");
            formatedTime = moment(date).tz(tz).format("hh:mmA");
          } else {
            formatedDate = moment(date).tz(tz).format("MM/DD/YYYY");
            formatedTime = moment(date).tz(tz).format("hh:mm");
          }

          if (includeOriginal && status !== "Confirmed" && status !== "Completed") {
            formatedTime = "[orig.] " + formatedTime;
          }
          break;

        default:
          formatedDate = moment(date).tz(tz).format("L");
          break;
      }

      return { formatedTime, formatedDate };
    }
  },
};
</script>

<style scoped>
.Time {
  font-size: 22px;
  font-weight: 900;
}

.Date {
  font-size: 18px;
}
.compact-time {
  font-size: 1.375rem;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
}

.compact-day {
  color: var(--schedule-muted, currentColor);
  font-size: 0.9375rem;
}
</style>
