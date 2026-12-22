<template>
  <v-card class="ds-card mb-6" variant="flat">
    <v-toolbar color="transparent" density="compact" class="px-2">
      <v-icon class="mr-2" color="primary">mdi-school-outline</v-icon>
      <span
        class="text-subtitle-1 font-weight-bold"
        style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary))"
      >
        Training Progress
      </span>
    </v-toolbar>
    <v-divider></v-divider>
    <v-card-text>
      <p class="text-body-2 mb-4 text-muted">
        {{ store.labName }} · Review exercises and past completions for active lab members.
      </p>
      <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-school-outline" @click="show"
        >View progress</v-btn
      >
      <v-btn variant="text" size="small" :href="guide" target="_blank" rel="noopener">
        How to review progress ↗
      </v-btn>
    </v-card-text>
    <v-dialog v-model="open" max-width="1120" scrollable>
      <v-card rounded="lg">
        <v-card-title class="d-flex align-center flex-wrap ga-2 px-5 pt-4">
          Training progress
          <v-spacer />
          <v-btn variant="text" prepend-icon="mdi-refresh" :loading="loading" @click="load">Refresh</v-btn>
          <v-btn icon="mdi-close" variant="text" aria-label="Close progress" @click="open = false" />
        </v-card-title>
        <v-card-text>
          <p class="text-body-2 mb-4">
            {{ store.labName }} · Active lab members
            <span v-if="updated"> · Updated {{ updated }}</span>
          </p>
          <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
          <template v-else>
            <div class="filters">
              <button
                v-for="item in filters"
                :key="item.id"
                :aria-pressed="filter === item.id"
                @click="filter = item.id"
              >
                <strong>{{ item.count }}</strong
                >{{ item.title }}
              </button>
            </div>
            <p class="my-3 text-body-2">
              Completed includes anyone who finished the checklist, even if they started again.
              Limited sessions without an eligible study do not count as completed.
            </p>
            <v-text-field
              v-model="search"
              label="Find a lab member"
              prepend-inner-icon="mdi-magnify"
              clearable
              density="compact"
              variant="outlined"
              hide-details
            />
            <v-progress-linear v-if="loading" indeterminate class="mt-2" />
            <v-table v-else class="mt-2">
              <thead>
                <tr>
                  <th>Lab member</th>
                  <th>Latest attempt</th>
                  <th>Exercises</th>
                  <th>Last activity</th>
                  <th>Last completion</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="person in visible" :key="person.id">
                  <tr>
                    <td>
                      <strong>{{ person.name }}</strong
                      ><small>{{ person.role }}</small>
                    </td>
                    <td>
                      <v-chip size="small" :color="color(person.latest)">{{ label(person.latest) }}</v-chip>
                      <small v-if="person.latest">{{ mode(person.latest) }}</small>
                    </td>
                    <td class="meter">
                      <template v-if="person.latest">
                        {{ person.latest.count }} / {{ person.latest.total }}
                        <v-progress-linear
                          class="mt-1"
                          rounded
                          height="6"
                          :color="color(person.latest)"
                          :model-value="(100 * person.latest.count) / person.latest.total"
                        /> </template
                      ><span v-else>—</span>
                    </td>
                    <td>{{ date(person.latest?.lastActivityAt) }}</td>
                    <td>
                      <template v-if="person.finished"
                        ><strong>{{ mode(person.finished) }}</strong>
                        <small>{{ date(person.finished.completedAt) }}</small></template
                      ><span v-else>—</span>
                    </td>
                    <td>
                      <v-btn
                        v-if="person.latest"
                        variant="text"
                        size="small"
                        color="primary"
                        :aria-expanded="expanded === person.id"
                        :aria-label="'View exercises for ' + person.name"
                        @click="expanded = expanded === person.id ? null : person.id"
                        >{{ expanded === person.id ? "Hide" : "View" }}</v-btn
                      >
                    </td>
                  </tr>
                  <tr v-if="expanded === person.id">
                    <td colspan="6" class="details">
                      <details v-for="(a, i) in person.attempts" :key="a.sessionId" :open="i === 0">
                        <summary
                          >{{ mode(a) }} · {{ label(a) }} · {{ a.count }}/{{ a.total }} ·
                          {{ date(a.endedAt || a.lastActivityAt) }}</summary
                        >
                        <template v-for="(task, index) in a.tasks" :key="task.key">
                          <h4 v-if="task.group && task.group !== a.tasks[index - 1]?.group" class="mt-3">
                            {{ task.group }}
                          </h4>
                          <div class="task">
                            <span
                              ><v-icon size="18" :color="task.completedAt ? 'teal' : 'grey'">{{
                                task.completedAt ? "mdi-check-circle" : "mdi-circle-outline"
                              }}</v-icon>
                              {{ task.title }}</span
                            >
                            <span>{{ task.completedAt ? date(task.completedAt) : taskLabel(task, a) }}</span>
                          </div>
                        </template>
                      </details>
                    </td>
                  </tr>
                </template>
                <tr v-if="!visible.length">
                  <td colspan="6" class="text-center">No lab members match this view.</td>
                </tr>
              </tbody>
            </v-table>
          </template>
        </v-card-text>
      </v-card>
    </v-dialog>
  </v-card>
</template>
<script setup>
import { ref, computed, watch } from "vue";
import api from "@/services/api";
import { useMainStore } from "@/stores/mainStore";
const store = useMainStore();
const guide = import.meta.env.BASE_URL + "guides/training-mode-guide.html#progress";
const open = ref(false),
  loading = ref(false),
  error = ref(""),
  updated = ref("");
const people = ref([]),
  filter = ref("all"),
  search = ref(""),
  expanded = ref(null);
const rows = computed(() =>
  people.value.map(p => {
    const latest = p.attempts[0];
    const finished = p.attempts.find(a => a.completedAt);
    const group = finished
      ? "completed"
      : !latest
      ? "new"
      : ["active", "paused", "provisioning"].includes(latest.state)
      ? "started"
      : "incomplete";
    return { ...p, latest, finished, group };
  })
);
const filters = computed(() =>
  Object.entries({
    all: "All members",
    completed: "Completed",
    started: "In progress",
    incomplete: "Incomplete",
    new: "Not started"
  }).map(([id, title]) => ({
    id,
    title,
    count: rows.value.filter(p => id === "all" || p.group === id).length
  }))
);
const visible = computed(() =>
  rows.value.filter(
    p =>
      (filter.value === "all" || p.group === filter.value) &&
      p.name.toLowerCase().includes((search.value || "").trim().toLowerCase())
  )
);
const mode = a => (a.level === "full" ? "With email" : "In DRDB") + (a.limited ? " · Limited" : "");
const date = value =>
  value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
function label(a) {
  if (!a) return "Not started";
  if (a.completedAt) return "Completed";
  return {
    active: "In progress",
    paused: "Paused",
    expired: "Expired",
    ended: "Ended",
    provisioning: "Starting",
    failed: "Needs attention",
    tearing_down: "Ending"
  }[a.state];
}
const color = a =>
  a?.completedAt
    ? "teal"
    : a?.state === "active"
    ? "primary"
    : a?.state === "failed"
    ? "error"
    : "grey-darken-1";
function taskLabel(t, a) {
  if (!t.available)
    return t.key === "offer" && a.level === "basic" ? "Earlier checklist" : "Needs an eligible study";
  if (t.key === "change" && (a.movedAt || a.cancelledAt))
    return a.movedAt ? "Cancellation remaining" : "Rescheduling remaining";
  return "Incomplete";
}
let request = 0;
function show() {
  open.value = true;
  load();
}
async function load() {
  const id = ++request;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await api().get("training/progress");
    if (id !== request) return;
    people.value = data;
    updated.value = new Date().toLocaleTimeString();
  } catch (e) {
    if (id === request) error.value = e.response?.data?.message || "Could not load training progress.";
  } finally {
    if (id === request) loading.value = false;
  }
}
watch(open, value => {
  if (!value) {
    request++;
    people.value = [];
    expanded.value = null;
    search.value = "";
    filter.value = "all";
    updated.value = "";
  }
});
watch(
  () => store.lab,
  () => {
    open.value = false;
  }
);
</script>
<style scoped>
.filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(115px, 1fr));
  gap: 10px;
}
.filters button {
  border: 1px solid #d4dfed;
  border-radius: 12px;
  padding: 12px 16px;
  text-align: left;
  font-size: 14px;
}
.filters button[aria-pressed="true"] {
  border-color: #1e40af;
  color: #1e40af;
  background: #edf3ff;
}
.filters strong {
  display: block;
  font-size: 24px;
  line-height: 1.35;
}
td {
  padding-block: 12px !important;
}
td small {
  display: block;
  font-size: 12px;
  color: #506176;
  margin-top: 3px;
}
.meter {
  min-width: 112px;
}
.details {
  background: #f6f9fc;
}
summary {
  cursor: pointer;
  font-weight: 600;
  padding: 8px 0;
}
.task {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  border-top: 1px solid #dfe6ef;
  padding: 8px 0;
}
</style>
