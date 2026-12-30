<template>
  <v-alert v-if="!w.studyId" density="compact" type="info"
    >Only registration is available until your lab has an eligible active study.</v-alert
  >
  <v-alert v-else-if="w.practiceStudies" density="compact" type="info"
    >Your lab has no eligible active study, so this session uses fictional practice studies.</v-alert
  >
  <div class="guide">
    <v-select
      density="compact"
      :label="activeGroup ? 'Practice scenario · ' + activeGroup : 'Practice scenario'"
      :items="scenarioOptions"
      v-model="selected"
      hide-details
      @update:model-value="go"
    />
    <div>
      <strong
        >{{ tasks.filter(t => t.done).length }} /
        {{ tasks.filter(t => !t.props.disabled).length }} complete</strong
      >
      · {{ brief[0] }}
      <details v-if="selected === 'confirm' && connected && session.level === 'basic' && !w.done.offer">
        <summary>Optional · Practice by email instead</summary>
        <p>
          Verify an inbox you control before opening Offer times. Practice offers sent there stay in your
          inbox.
        </p>
        <div v-if="!proof" class="d-flex flex-wrap ga-2">
          <v-text-field
            v-if="!codeSent"
            label="Practice inbox"
            v-model="email"
            type="email"
            density="compact"
            hide-details
          />
          <v-text-field v-else label="Six-digit code" v-model="code" density="compact" hide-details />
          <v-btn :loading="verifying" @click="verify">{{ codeSent ? "Verify" : "Send code" }}</v-btn>
        </div>
        <p v-else>Inbox verified. Open Offer times to email the practice offer.</p>
        <p v-if="issue">{{ issue }}</p>
      </details>
      <div v-if="w.awaiting">
        Respond in your verified inbox, then reopen Offered times.
        <v-btn :disabled="busy" @click="execute('action', { action: 'poll' })">Check for response</v-btn>
      </div>
      <span v-if="w.done[selected] && !extraTask" role="status" class="text-success font-weight-bold"
        >Scenario complete</span
      >
      <details :key="selected"><summary>Show hint</summary>{{ brief[1] }}</details>
    </div>
    <div v-if="w.done[selected] && !extraTask">
      <v-btn
        v-if="next"
        color="primary"
        :disabled="busy"
        @click="
          selected = next.value;
          go();
        "
        >Next scenario</v-btn
      >
      <v-btn variant="text" :disabled="busy" @click="retry">Practice again</v-btn>
    </div>
  </div>
  <v-tabs v-model="page" color="primary" density="compact" @update:model-value="navigate($event)">
    <v-tab value="/family">Family information</v-tab>
    <v-tab value="/schedule">Schedule studies</v-tab>
    <v-tab value="/appointment"
      >Study appointments
      <v-chip v-if="newReplies" size="x-small" color="error" variant="flat" class="ml-2"
        >{{ newReplies }} new</v-chip
      ></v-tab
    >
  </v-tabs>
  <v-alert v-if="frameError" type="warning" density="compact" closable @click:close="frameError = ''">{{
    frameError
  }}</v-alert>
  <iframe
    ref="frame"
    :key="generation"
    title="DRDB practice screens"
    src="/?practice-frame"
    sandbox="allow-scripts allow-same-origin allow-modals allow-forms"
    @load="mount"
  />
</template>
<script setup>
import { computed, ref, watch, onBeforeUnmount } from "vue";
import api from "@/services/api";
import { trackActivity } from "@/services/session";
import { useMainStore } from "@/stores/mainStore";
import moment from "moment-timezone";
const props = defineProps({ session: Object, connected: Boolean, execute: Function, busy: Boolean });
const store = useMainStore();
const email = ref(store.user || ""),
  code = ref(""),
  proof = ref(""),
  issue = ref(""),
  codeSent = ref(false),
  verifying = ref(false);
async function verify() {
  verifying.value = true;
  issue.value = "";
  try {
    const { data } = await api().post(
      "training/verify-email",
      codeSent.value ? { code: code.value } : { email: email.value },
      { headers: { "X-Training-Session": String(props.session.id) } }
    );
    if (codeSent.value) proof.value = data.proof;
    else codeSent.value = true;
  } catch (e) {
    issue.value = e.response?.data?.message || "Verification unavailable. You can practice without email.";
  } finally {
    verifying.value = false;
  }
}
const w = computed(() => props.session.workspace);
const newReplies = computed(() => w.value.inbox?.filter(t => t.status === "new").length || 0);
const tasks = computed(() =>
  w.value.lessons.map(([value, title, group]) => ({
    group,
    title: (w.value.done[value] ? "✓ " : "") + title,
    value,
    done: w.value.done[value],
    props: { disabled: !w.value.studyId && value !== "family" }
  }))
);
const scenarioOptions = computed(() => {
  const groups = new Map();
  for (const task of tasks.value) {
    if (!groups.has(task.group)) groups.set(task.group, []);
    groups.get(task.group).push(task);
  }
  return Array.from(groups, ([group, items]) => {
    const available = items.filter(t => !t.props.disabled);
    const progress = available.length
      ? available.filter(t => t.done).length + "/" + available.length
      : "Unavailable";
    return [
      { type: "subheader", title: group + " · " + progress, props: { disabled: true } },
      ...items
    ];
  }).flat();
});
const next = computed(() => tasks.value.find(t => !t.done && !t.props.disabled));
// Start new attempts in Family Communication. Resume the next task on later visits.
const selected = ref(
  w.value.inbox?.length && !Object.keys(w.value.done).length ? "confirm" : next.value?.value || "family"
);
const activeGroup = computed(() => tasks.value.find(t => t.value === selected.value)?.group);
const path = () =>
  ["family", "withdraw", "siblings", "multistudy", "contact", "addchild", "fixchild", "merge"].includes(selected.value)
    ? "/family"
    : ["recruit", "decline"].includes(selected.value)
    ? "/schedule"
    : "/appointment";
const page = ref(path());
const frameError = ref("");
const extraTask = ref("");
const generation = ref(0),
  frame = ref();
let navigate = () => {},
  closed = false;
function go() {
  extraTask.value = "";
  frameError.value = "";
  page.value = path();
  navigate(page.value);
}
async function retry() {
  const result = await props.execute("action", { action: "retry", scenario: selected.value });
  if (result?.session) {
    page.value = path();
    generation.value++;
  }
}
const brief = computed(() => {
  const data = w.value;
  const family = id => data.families.find(f => f.id === id)?.name;
  const target = id => family(data.visits.find(v => v.id === id)?.familyId);
  if (extraTask.value === "cancel" && !data.done.cancel)
    return [
      "Extra practice · Read " + target(3) + "’s reply and handle the request.",
      "Open the linked appointment, choose Cancelled and enter the reason in Notes."
    ];
  if (data.inbox?.some(t => t.task === selected.value && t.updatedAt && t.status !== "resolved"))
    return [
      "The schedule has been updated. Return to Family Communication to resolve the reply.",
      "You can send a practice reply first. Your message stays in this workspace."
    ];
  const reported = key => data.records?.[key] || {};
  const born = key => moment(reported(key).dob).format("MMMM D, YYYY");
  return {
    contact: [
      family(reported("contact").familyId) +
        " has a new phone number, " +
        reported("contact").phone +
        ", and a new email, " +
        reported("contact").email +
        ".",
      "Search for the family, choose Edit Family, replace both values and save."
    ],
    addchild: [
      family(reported("addchild").familyId) +
        " had a baby: " +
        reported("addchild").name +
        ", a girl born " +
        born("addchild") +
        ".",
      "Open the family and choose Add Child. Enter the name, sex and date of birth, then save."
    ],
    fixchild: [
      family(reported("fixchild").familyId) +
        " says their daughter’s name is spelled " +
        reported("fixchild").name +
        " and she was born " +
        born("fixchild") +
        ".",
      "Open the family, use the menu on the child’s card and choose Edit. Correct the record instead of adding another."
    ],
    merge: [
      family(reported("merge").familyId) + " has the same child entered twice. Merge the two records.",
      "Choose Merge Duplicate Children. Keep the record with the sex and participation history as the master."
    ],
    family: [
      "Register a fictional caregiver and two children. Record home language, an email address and a note about contact preferences.",
      "Search by Caregiver Name first. Use that same name for the new record. Add both children and save a note or conversation."
    ],
    recruit: [
      "Recruit a child from the practice family named after a study. Log the attempt and create a TBD visit.",
      "Choose a study, review the eligible child, then choose Interested or Left a message and include a schedule note."
    ],
    confirm: [
      "Read the latest reply from " + target(1) + " in Family Communication and act on it.",
      "Preview the message. Use Offer times, replace the occupied slot and select Book this time after the reply. Choose Update appointment time to confirm."
    ],
    move: [
      "Read " + target(2) + "’s email and update the existing appointment.",
      "Edit the appointment, update the time, assign staff and enter a schedule note. For extra practice cancel " +
        target(3) +
        " with a reason."
    ],
    decline: [
      target(9) + " declined just this invitation. Keep the family eligible for future studies.",
      "Select " +
        data.studies.find(s => s.id === data.studyId)?.name +
        " in Schedule studies. Find the family, choose Rejected and use Record decline. Add a schedule note."
    ],
    defer: [
      "Read the reply from " + target(10) + " and plan follow-up.",
      "Use Defer follow-up on the TBD visit. Include a future date and reason."
    ],
    withdraw: [
      target(5) + " asked to stop all future recruitment.",
      "Find the family and use the hand icon next to Next Contact Date."
    ],
    complete: [
      target(4) + " attended. Mark the visit completed, plan follow-up and draft thanks.",
      "Finalize with a future contact date. Use the thank-you composer or record the draft in the family conversation."
    ],
    missed: [
      "Read " + target(13) + "’s message about the past visit. Record the outcome and plan follow-up.",
      "Select No Show. Write a schedule note and finalize with a future date."
    ],
    siblings: [
      "Practice Maple needs consecutive morning visits for Mia and Leo. Assign different studies and an experimenter for each visit, then draft one confirmation.",
      "Open the family. Schedule each child separately on the same day at 9 and 10 or 10 and 11. Save the combined draft as a family note."
    ],
    multistudy: [
      "Practice Juniper can only make one trip. Book at least two studies Nora is eligible for into the same visit.",
      "Open the family and schedule Nora. Pick a study, add a second one with Nora’s button under Additional appointment(s), assign an experimenter to each, then choose a free future time."
    ]
  }[selected.value];
});
async function mount() {
  const { lab, labName, name, userID, role } = store;
  const id = props.session.id,
    version = generation.value;
  const valid = () => !closed && version === generation.value && props.session.id === id;
  try {
    trackActivity(frame.value.contentWindow);
    navigate = await frame.value.contentWindow.mountPractice({
      report: message => {
        if (valid()) frameError.value = message;
      },
      subscribe(listener) {
        return watch(() => w.value.revision, listener);
      },
      selectTask(task) {
        if (!valid()) return;
        extraTask.value = task === "cancel" ? "cancel" : "";
        if (tasks.value.some(t => t.value === task)) selected.value = task;
      },
      start: page.value,
      profile: { lab, labName, name, userID, role },
      read: () => ({
        ...JSON.parse(JSON.stringify(w.value)),
        emailReady: !!proof.value || props.session.level === "full"
      }),
      async save(input) {
        if (!valid()) throw new Error("This practice session has ended.");
        if (input.action === "offer" && input.email && proof.value) {
          input.proof = proof.value;
          proof.value = "";
          codeSent.value = false;
          code.value = "";
        }
        const response = await props.execute("action", input);
        if (!response?.session || !valid())
          throw new Error(response?.error || "Practice is busy. Try again.");
      }
    });
    if (valid()) navigate(page.value);
  } catch {
    if (valid()) frameError.value = "The practice screens could not load. Reload this page to resume.";
  }
}
onBeforeUnmount(() => {
  closed = true;
});
</script>
<style scoped>
.guide {
  display: grid;
  grid-template-columns: minmax(240px, 310px) 1fr auto;
  align-items: center;
  gap: 16px;
  background: #edf5ff;
  border-radius: 12px;
  padding: 12px 16px;
  font-size: 14px;
}
summary {
  cursor: pointer;
  color: #1e40af;
}
iframe {
  width: 100%;
  height: calc(100dvh - 230px);
  min-height: 540px;
  border: 0;
  display: block;
}
@media (max-width: 760px) {
  .guide {
    grid-template-columns: 1fr;
    gap: 6px;
  }
}
</style>
