<template>
  <v-btn
    v-if="bridge"
    variant="tonal"
    size="small"
    color="primary"
    prepend-icon="mdi-calendar"
    @click.stop="show"
    >Practice calendar</v-btn
  >
  <v-dialog v-if="bridge" v-model="open" max-width="1140" scrollable aria-label="Practice calendar">
    <v-card>
      <v-toolbar density="compact" color="transparent">
        <v-toolbar-title>Practice calendar</v-toolbar-title>
        <v-btn icon="mdi-close" aria-label="Close calendar" @click="open = false" />
      </v-toolbar>
      <v-card-text class="pt-0">
        <div class="d-flex flex-wrap align-center ga-2 mb-3">
          <v-btn variant="outlined" size="small" @click="start = today()">Today</v-btn>
          <v-btn
            icon="mdi-chevron-left"
            size="small"
            aria-label="Previous seven days"
            variant="text"
            @click="move(-7)"
          />
          <strong>{{ days[0].format("MMM D") }} – {{ days[6].format("MMM D, YYYY") }}</strong>
          <v-btn
            icon="mdi-chevron-right"
            size="small"
            aria-label="Next seven days"
            variant="text"
            @click="move(7)"
          />
          <input
            type="date"
            aria-label="Calendar start date"
            :value="start"
            @change="jump($event.target.value)"
          />
          <v-spacer />Practice room · {{ workspace.zone }}
        </div>
        <div class="d-flex flex-wrap align-center ga-3 text-caption mb-3">
          <span v-for="(label, kind) in labels" :key="kind" :class="['legend', kind]">{{ label }}</span>
          <span>Simulated events · One hour each · No invitations sent</span>
        </div>
        <div class="scroll">
          <div class="week" :style="{ '--rows': last - first }">
            <div class="times">
              <div v-for="n in last - first" :key="n">{{ clock(first + n - 1) }}</div>
            </div>
            <div v-for="day in days" :key="day.format()" class="day">
              <div class="head" :class="{ today: day.format('YYYY-MM-DD') === today() }">
                {{ day.format("ddd D") }}
              </div>
              <div class="hours">
                <button
                  v-for="e in onDay(day)"
                  :key="e.id"
                  :class="['event', e.kind, { chosen: selected?.id === e.id }]"
                  :style="{ top: offset(e) + 'px' }"
                  :aria-label="e.status + ' · ' + e.title + ' · ' + format(e.start)"
                  @click="selection = e.id"
                >
                  <b>{{ time(e.start) }} · {{ e.status }}</b>
                  <span>{{ e.title }}</span
                  ><span v-if="e.family">{{ e.family }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        <div class="mt-3 d-flex align-center flex-wrap ga-2" aria-live="polite">
          <template v-if="selected">
            <div>
              <strong>{{ selected.title }} · {{ selected.status }}</strong>
              <div>{{ format(selected.start) }} – {{ time(selected.end) }}</div>
              <div v-if="selected.family">
                {{ selected.family }} · {{ selected.child }} · Booking #{{ selected.visitId }}
                <div v-for="(assignment, index) in selected.assignments" :key="index">
                  {{ selected.assignments.length > 1 ? assignment.study : "Experimenter" }} ·
                  {{ assignment.staff || "Unassigned" }}
                </div>
              </div>
            </div>
            <v-spacer />
            <v-btn v-if="editable && canOpen" color="primary" variant="tonal" @click="edit"
              >Open appointment</v-btn
            >
          </template>
          <span v-else>{{
            visible.length ? "Select an event to see its details." : "No room events during these seven days."
          }}</span>
        </div>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>
<script setup>
import { ref, computed, inject, onBeforeUnmount, watch } from "vue";
import moment from "moment-timezone";
import { roomEvents } from "./calendar";
import api from "@/services/api";
const props = defineProps({ anchor: String, editable: Boolean });
const emit = defineEmits(["open-appointment"]);
const bridge = inject("practiceInbox", null);
const workspace = ref(null),
  open = ref(false),
  start = ref(""),
  selection = ref(null);
const labels = { appointment: "Study appointment", offer: "Tentative hold", calendar: "Room unavailable" };
const zoned = value => moment.tz(value, workspace.value.zone);
const today = () => moment.tz(workspace.value.zone).format("YYYY-MM-DD");
const time = value => zoned(value).format("h:mm A");
const format = value => zoned(value).format("ddd, MMM D · h:mm A z");
const clock = h => (h % 12 || 12) + (h < 12 ? " AM" : " PM");
const days = computed(() => Array.from({ length: 7 }, (_, i) => zoned(start.value).add(i, "days")));
const events = computed(() => roomEvents(workspace.value));
const visible = computed(() =>
  events.value.filter(e => zoned(e.start).isBetween(days.value[0], days.value[6], "day", "[]"))
);
const onDay = day => visible.value.filter(e => zoned(e.start).isSame(day, "day"));
const first = computed(() => Math.min(8, ...visible.value.map(e => zoned(e.start).hour())));
const last = computed(() =>
  Math.max(17, ...visible.value.map(e => zoned(e.start).hour() + 1 + (zoned(e.start).minute() ? 1 : 0)))
);
const offset = e => {
  const from = zoned(e.start);
  return (from.hour() - first.value + from.minute() / 60) * 66;
};
const selected = computed(() => visible.value.find(e => e.id === selection.value));
const canOpen = computed(() =>
  selected.value?.kind === "offer" ? !!workspace.value.response : [2, 3].includes(selected.value?.visitId)
);
function jump(value) {
  if (moment(value, "YYYY-MM-DD", true).isValid()) start.value = value;
  selection.value = null;
}
function move(n) {
  jump(
    zoned(start.value)
      .add(n, "days")
      .format("YYYY-MM-DD")
  );
}
function reload() {
  workspace.value = bridge.read();
}
let stop;
function show() {
  reload();
  const anchor = props.anchor && zoned(props.anchor);
  jump(anchor?.isValid() ? anchor.format("YYYY-MM-DD") : today());
  open.value = true;
  stop = bridge.subscribe(reload);
}
watch(open, value => {
  if (!value) stop?.();
});
onBeforeUnmount(() => stop?.());
async function edit() {
  const id = selected.value.visitId;
  const { data } = await api().get("family-email-replies/" + id + "/schedule");
  bridge.selectTask(workspace.value.inbox.find(t => t.id === id)?.task);
  open.value = false;
  emit("open-appointment", data);
}
</script>
<style scoped>
.scroll {
  overflow: auto;
  max-height: 52vh;
  border: 1px solid #dce3ec;
  border-radius: 10px;
}
.week {
  display: grid;
  grid-template-columns: 64px repeat(7, minmax(123px, 1fr));
  min-width: 925px;
  font-size: 12px;
}
.head {
  height: 34px;
  display: grid;
  place-items: center;
  background: #f1f5f9;
  position: sticky;
  top: 0;
  z-index: 2;
  font-weight: 600;
}
.today {
  color: #1648a0;
  background: #deebff;
}
.day {
  border-left: 1px solid #dce3ec;
}
.hours {
  position: relative;
  height: calc(var(--rows) * 66px);
  background: repeating-linear-gradient(#dce3ec 0 1px, transparent 1px 66px);
}
.times {
  padding-top: 34px;
  text-align: center;
  color: #546578;
}
.times div {
  height: 66px;
  padding-top: 4px;
}
.event {
  position: absolute;
  left: 2px;
  width: calc(100% - 4px);
  height: 64px;
  border-radius: 6px;
  border-left: 4px solid currentColor;
  padding: 4px;
  text-align: left;
  line-height: 17px;
}
.event span,
.event b {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.appointment {
  background: #e0ecff;
  color: #16479e;
}
.offer {
  background: #fff1ce;
  color: #854800;
}
.calendar {
  background: #e9edf2;
  color: #465367;
}
.event:hover,
.chosen {
  outline: 2px solid currentColor;
  z-index: 1;
}
.legend {
  padding: 2px 8px;
  border-radius: 5px;
}
input {
  border: 1px solid #c4d0de;
  border-radius: 5px;
  padding: 4px 8px;
}
</style>
