<template>
  <div class="practice">
    <aside>
      <h2>Practice scenarios</h2>
      <p class="my-2">{{ completed }} of {{ available.length }} exercises complete</p>
      <v-alert v-if="completed === available.length" type="success" variant="tonal" class="mb-3"
        >All available exercises complete. You can keep practicing or end training.</v-alert
      >
      <v-progress-linear
        :model-value="(100 * completed) / available.length"
        color="teal"
        rounded
        height="7"
        class="mb-4"
      />
      <button
        v-for="task in tasks"
        :key="task.id"
        class="step"
        :class="{ selected: task.id === selected }"
        :disabled="task.skip"
        @click="select(task.id)"
      >
        <v-icon :color="task.done ? 'teal' : undefined">{{
          task.done ? "mdi-check-circle" : "mdi-circle-outline"
        }}</v-icon>
        <span
          ><small v-if="task.group">{{ task.group }}</small
          >{{ task.title }}<small v-if="task.skip">{{ task.skip }}</small></span
        >
      </button>
      <p class="my-4 text-body-2">One practice room · 60-minute visits · {{ w.zone }}</p>
    </aside>
    <section>
      <v-card class="pa-5 lesson" variant="flat" :disabled="busy">
        <h2>{{ current.title }}</h2>
        <p class="my-3">{{ current.hint }}</p>
        <details v-if="current.tip" class="mb-4"
          ><summary class="text-primary" style="cursor:pointer">Show hint</summary>
          <p class="note">{{ current.tip }}</p></details
        >
        <v-alert v-if="current.done" type="success" variant="tonal" class="mb-4"
          >Exercise complete
          <v-btn
            v-if="w.curriculum"
            class="ml-2"
            variant="text"
            @click="act({ action: 'retry', scenario: selected })"
            >Practice again</v-btn
          ></v-alert
        >
        <p v-if="w.earned?.[selected] && !current.done" class="note">
          Practicing again. Your trainer still sees your original completion.
        </p>
        <TrainingCase
          v-if="w.curriculum && (w.outcomes[selected] || ['family', 'siblings'].includes(selected))"
          :key="selected + String(!!current.done)"
          :id="selected"
          :w="w"
          @act="act"
        />
        <template v-if="!w.curriculum && selected === 'family'">
          <v-text-field label="Fictional parent name" v-model="parent" />
          <v-text-field label="Child name" v-model="childName" />
          <v-text-field label="Date of birth" type="date" v-model="dob" />
          <v-text-field label="Home language" v-model="language" />
          <v-btn color="primary" @click="act({ action: 'family', name: parent, childName, dob, language })"
            >Add family and child</v-btn
          >
        </template>
        <template v-if="['history', 'recruit'].includes(selected)">
          <v-select
            v-if="selected === 'recruit'"
            v-model="studyId"
            label="Study"
            :items="w.studies.filter(s => s.id !== -1)"
            item-title="name"
            item-value="id"
            @update:model-value="chooseTarget"
          />
          <v-select
            label="Practice family"
            v-model="familyId"
            :items="w.families"
            item-title="name"
            item-value="id"
          />
          <p v-if="selected === 'recruit'" class="mb-3">
            {{ study?.type }} ·
            {{ study?.ages.map(a => a.join("–") + " months").join(", ") || "No age restriction" }}
          </p>
          <template v-if="w.curriculum">
            <p v-for="line in family.notes" :key="line" class="note">{{ line }}</p>
            <v-textarea v-if="!current.done" label="Recruitment attempt note" v-model="note" rows="2" />
          </template>
          <div v-for="(child, i) in family.children" :key="i" class="row">
            <div>
              <strong>{{ child.name }}</strong> · Born {{ child.dob }}
              <div v-if="child.language">{{ child.language }}</div>
              <div v-if="w.curriculum">
                Previous studies ·
                {{
                  child.history.map(id => w.studies.find(s => s.id === id)?.name || "#" + id).join(", ") ||
                    "None"
                }}
              </div>
              <div v-if="selected === 'recruit'">{{ child.eligibility[studyId] || "Eligible" }}</div>
            </div>
            <v-btn
              v-if="selected === 'recruit' && !(w.curriculum && current.done)"
              :disabled="!!child.eligibility[studyId]"
              color="primary"
              @click="act({ action: 'recruit', note, familyId, studyId, child: i })"
              >Create TBD visit</v-btn
            >
          </div>
          <template v-if="selected === 'history'">
            <h3 class="my-3">Conversations</h3>
            <p v-for="(line, i) in family.notes" :key="i" class="note">{{ line }}</p>
            <v-textarea label="Practice conversation note" v-model="note" rows="2" class="mt-4" />
            <v-btn color="primary" :disabled="!note.trim()" @click="act({ action: 'note', familyId, note })"
              >Save note</v-btn
            >
          </template>
        </template>
        <template
          v-if="
            selected === 'offer' ||
              (w.curriculum &&
                selected === 'confirm' &&
                !w.done.confirm &&
                (!w.response || replaceOffer) &&
                !w.awaiting)
          "
        >
          <p v-if="w.curriculum && ['declined', 'expired'].includes(w.offerResult)" class="note">
            The offer was {{ w.offerResult }}. Choose three new times.
          </p>
          <v-alert v-if="w.conflict" type="warning" variant="tonal" class="mb-3"
            >One or more hours conflict. The practice room is booked at {{ format(w.busy) }}. Choose three
            non-overlapping hours.</v-alert
          >
          <v-text-field
            v-for="(_, i) in slots"
            :key="i"
            type="datetime-local"
            :label="'Option ' + (i + 1)"
            v-model="slots[i]"
          />
          <template v-if="w.level === 'basic'">
            <p v-if="w.response && !replaceOffer" class="note">
              The family chose {{ format(w.response) }}.
              {{ w.curriculum ? "Confirm this time below." : "Confirm this time in the next exercise." }}
            </p>
            <p v-else class="mb-3">
              The practice family will choose a time here in DRDB. No email will be sent.
            </p>
            <v-btn
              color="primary"
              :disabled="!validSlots || w.visits[0]?.status !== 'TBD' || verifying"
              @click="offer()"
              >{{ w.warning ? "Offer times in DRDB" : "Check room availability" }}</v-btn
            >
            <details v-if="emailAvailable && w.warning && !w.done.offer" class="mt-5">
              <summary class="text-primary" style="cursor:pointer"
                >Optional · Practice by email instead</summary
              >
              <p class="my-3">
                Use an inbox you control to receive the offer and respond as the parent. Delivered messages
                stay in your inbox.
              </p>
              <v-alert v-if="issue" type="warning" variant="tonal">{{ issue }}</v-alert>
              <v-text-field
                v-model="email"
                label="Your practice inbox"
                type="email"
                @update:model-value="
                  sent = false;
                  code = '';
                "
              />
              <v-btn variant="tonal" :disabled="!email || verifying" @click="verify(false)"
                >Send verification code</v-btn
              >
              <div v-if="sent" class="mt-3">
                <v-text-field label="Six-digit code" v-model="code" />
                <v-btn
                  color="primary"
                  :loading="verifying"
                  :disabled="!validSlots || code.length !== 6"
                  @click="verify(true)"
                  >Verify and email offer</v-btn
                >
              </div>
            </details>
          </template>
          <v-btn
            v-else
            color="primary"
            :disabled="!validSlots || w.visits[0]?.status !== 'TBD'"
            @click="offer()"
            >{{ w.warning ? "Send practice offer" : "Check room availability" }}</v-btn
          >
        </template>
        <template
          v-if="
            (selected === 'confirm' &&
              (!w.curriculum || (w.response && !replaceOffer) || w.awaiting || w.done.confirm)) ||
              selected === 'change' ||
              selected === 'move'
          "
        >
          <v-select
            v-if="!w.curriculum"
            v-model="visitId"
            label="Visit"
            :items="visits"
            item-title="label"
            item-value="id"
            @update:model-value="chooseVisit"
          />
          <div v-if="visit">
            <p class="mb-3">{{ label(visit) }} · {{ visit.status }} · {{ format(visit.time) }}</p>
            <div v-if="usesResponse" class="mb-4">
              <p v-if="w.offerResult === 'declined'">The family declined these times. Send a new offer.</p>
              <p v-else-if="w.offerResult === 'expired'">This offer expired. Send a new offer.</p>
              <div v-else-if="w.response">
                Selected time · {{ format(w.response) }}
                <v-btn v-if="w.curriculum" variant="text" @click="replaceOffer = true">Offer new times</v-btn>
              </div>
              <p v-else>
                {{ w.awaiting ? "Waiting for your form response." : "Complete the offer exercise first." }}
              </p>
              <v-btn v-if="w.awaiting" variant="outlined" @click="act({ action: 'poll' })"
                >Check for response</v-btn
              >
            </div>
            <template
              v-if="
                !(w.curriculum && current.done) && ['Confirmed', 'Rescheduling', 'TBD'].includes(visit.status)
              "
            >
              <v-text-field v-if="selected === 'move'" label="Reason for rescheduling" v-model="reason" />
              <v-text-field
                type="datetime-local"
                label="Visit time"
                v-model="when"
                :disabled="usesResponse"
              />
              <v-select
                label="Experimenter · no invitations sent"
                v-model="staffId"
                :items="w.staff"
                item-title="name"
                item-value="id"
              />
              <v-btn
                color="primary"
                :disabled="!staffId || !(usesResponse ? w.response : iso(when))"
                @click="
                  act({
                    action: visit.status === 'Confirmed' ? 'move' : 'confirm',
                    visitId,
                    reason,
                    staffId,
                    time: usesResponse ? w.response : iso(when)
                  })
                "
              >
                {{ visit.status === "Confirmed" ? "Reschedule" : "Confirm visit" }}
              </v-btn>
            </template>
            <div v-if="!w.curriculum && visit.status === 'Confirmed'" class="mt-5">
              <v-text-field label="Cancellation reason" v-model="reason" />
              <v-btn
                variant="outlined"
                color="error"
                :disabled="!reason.trim()"
                @click="act({ action: 'cancel', visitId, reason })"
                >Cancel visit</v-btn
              >
            </div>
            <div v-if="visit.time && ['Confirmed', 'Cancelled'].includes(visit.status)" class="note mt-4">
              <strong>Email preview</strong>
              <p>Practice only. This is a fictional appointment.</p>
              <p>Practice appointment {{ visit.status }} · {{ new Date(visit.time).toUTCString() }}</p>
              <v-btn
                v-if="w.level === 'full'"
                class="mt-2"
                :disabled="visit.sent === visit.time + visit.status"
                @click="act({ action: 'send', visitId })"
                >Send to practice inbox</v-btn
              >
            </div>
          </div>
        </template>
        <details v-if="selected === 'move'" class="mt-5">
          <summary>Extra practice · Cancel visit #3</summary>
          <p v-if="w.done.cancel">Visit #3 cancelled.</p>
          <template v-else
            ><p>The family can no longer attend.</p>
            <v-text-field label="Cancellation reason" v-model="cancelReason" /><v-btn
              @click="act({ action: 'cancel', visitId: 3, reason: cancelReason })"
              >Cancel visit #3</v-btn
            ></template
          >
        </details>
        <div v-if="current.done && nextTask" class="mt-4">
          <v-btn variant="text" color="primary" @click="select(nextTask.id)"
            >Next · {{ nextTask.title }}</v-btn
          >
        </div>
      </v-card>
      <div v-if="w.visits.length" class="mt-6 lesson pa-5">
        <h3>Practice appointments</h3>
        <div v-for="v in w.visits" :key="v.id" class="row">
          <div>
            <strong>{{ label(v) }}</strong
            ><small>{{ w.studies.find(s => s.id === v.studyId)?.name }} · {{ format(v.time) }}</small>
          </div>
          <v-chip size="small">{{ v.completed ? "Completed" : v.status }}</v-chip>
        </div>
      </div>
    </section>
  </div>
</template>
<script setup>
import TrainingCase from "./TrainingCase.vue";
import { computed, ref, watch } from "vue";
import moment from "moment-timezone";
import api from "@/services/api";
import { useMainStore } from "@/stores/mainStore";
const props = defineProps({ workspace: Object, busy: Boolean, emailAvailable: Boolean, sessionId: Number });
const emit = defineEmits(["act"]);
const w = computed(() => props.workspace);
const replaceOffer = ref(false);
const cancelReason = ref("");
const prompts = computed(() => ({
  family: [
    "“Please register both my children and email me about studies.” Invent names, birth dates and home languages. Record the request.",
    "Check for an existing parent first. Both children belong on one record."
  ],
  recruit: [
    "A parent returned our call. Review the family named after the study, document your attempt and open an unscheduled visit for an eligible child.",
    "Compare birth dates, past participation and conversation notes before creating a TBD visit."
  ],
  confirm: [
    "“Could you send three available times? I’ll pick one.” Resolve any conflicts, then book visit #1 with an experimenter.",
    "Check the proposed hours first. The room is occupied at " +
      format(w.value.busy) +
      ". Use the family’s response for the booking."
  ],
  move: [
    "“I have a work conflict. Can we move visit #2?” Record why and confirm a different future hour.",
    "Keep the same visit number and check the appointments below."
  ],
  decline: [
    "“We’ll pass on this study, but please keep us in mind for others.” Record the decision.",
    "Reject this invitation only. Keep the family available."
  ],
  defer: [
    "“We’re away for a while. Please try again later.” Document the call and plan a follow-up.",
    "Set a future date to temporarily pause recruitment."
  ],
  withdraw: [
    "“Please remove our whole family from future recruitment.” Record the request.",
    "Apply the contact restriction to the entire family."
  ],
  complete: [
    "The experimenter reports that the child finished study visit. Update participation, draft a thank-you and plan the next contact.",
    "Choose Completed and set a future date. The draft stays here."
  ],
  missed: [
    "Nobody arrived for the visit. You called and left a message. Document what happened and plan the next call.",
    "Keep the original visit in the record and mark it No Show."
  ],
  siblings: [
    "“Can Mia and Leo come on the same morning between 9 and noon?” Book consecutive hours in different eligible studies, assign staff and draft one confirmation.",
    "Try 9 and 10 on a free morning. Include both children and times in the draft."
  ]
}));
const tasks = computed(() => {
  const { done, studyId, level } = w.value;
  const skip = !studyId && "Needs an eligible active study";
  if (w.value.curriculum)
    return w.value.lessons.map(([id, title, group]) => ({
      id,
      title,
      group,
      hint: prompts.value[id][0],
      tip: prompts.value[id][1],
      done: done[id],
      skip: id !== "family" && skip
    }));
  return [
    {
      id: "history",
      title: "Explore family history",
      hint: "Read the conversation for Practice Rowan and add a note about the next call.",
      done: done.history
    },
    {
      id: "family",
      title: "Add a family",
      hint: "Invent a parent and child. Use fictional information throughout.",
      done: done.family
    },
    {
      id: "recruit",
      title: "Recruit a child",
      hint: "Compare eligibility, then create a TBD visit for the practice family named after the study.",
      done: done.recruit,
      skip
    },
    {
      id: "offer",
      title: "Offer three times",
      hint:
        "Check the room schedule and replace the conflicting time. Offer three available hours to the family.",
      done: done.offer,
      skip: skip || (level === "basic" && !w.value.practiceOffers && "Unavailable in this earlier session")
    },
    {
      id: "confirm",
      title: "Confirm a visit",
      hint:
        "Book visit #1 with an experimenter. " +
        (level === "full" || w.value.practiceOffers
          ? "Use the time the family chose."
          : "Choose a future hour."),
      done: done.confirm,
      skip
    },
    {
      id: "change",
      title: "Reschedule and cancel",
      hint:
        (done.move ? "✓ Moved visit #2. " : "Move visit #2 to another future hour. ") +
        (done.cancel ? "✓ Cancelled visit #3." : "Cancel visit #3 with a reason."),
      done: done.move && done.cancel,
      skip
    }
  ];
});
const available = computed(() => tasks.value.filter(t => !t.skip));
const completed = computed(() => available.value.filter(t => t.done).length);
const nextTask = computed(() => available.value.find(t => !t.done));
const selected = ref("history"),
  familyId = ref(1),
  studyId = ref(w.value.studyId),
  visitId = ref(1);
const current = computed(() => tasks.value.find(t => t.id === selected.value));
const family = computed(() => w.value.families.find(f => f.id === familyId.value) || w.value.families[0]);
const study = computed(() => w.value.studies.find(s => s.id === studyId.value));
const visit = computed(() => w.value.visits.find(v => v.id === visitId.value));
const usesResponse = computed(
  () =>
    (w.value.level === "full" || w.value.practiceOffers) &&
    visitId.value === 1 &&
    visit.value?.status === "TBD"
);
const label = v => {
  const f = w.value.families.find(f => f.id === v.familyId);
  return "#" + v.id + " · " + f.name + " · " + f.children[v.child].name;
};
const visits = computed(() =>
  w.value.visits
    .filter(v => !v.completed && ["Confirmed", "TBD", "Rescheduling", "Cancelled"].includes(v.status))
    .map(v => ({ ...v, label: label(v) }))
);
const parent = ref(""),
  childName = ref(""),
  language = ref(""),
  dob = ref(""),
  note = ref(""),
  reason = ref(""),
  when = ref(""),
  staffId = ref(null);
const format = t =>
  t
    ? moment(t)
        .tz(w.value.zone)
        .format("MMM D, YYYY · h:mm A z")
    : "No time set";
const local = t =>
  t
    ? moment(t)
        .tz(w.value.zone)
        .format("YYYY-MM-DDTHH:mm")
    : "";
const iso = t => (t ? moment.tz(t, "YYYY-MM-DDTHH:mm", true, w.value.zone).toISOString() : null);
const slots = ref(w.value.slots.map(local));
const validSlots = computed(() => slots.value.every(t => iso(t)));
const email = ref(useMainStore().user || ""),
  sent = ref(false),
  code = ref(""),
  issue = ref(""),
  verifying = ref(false);
function offer(proof) {
  act({ action: "offer", visitId: 1, slots: slots.value.map(iso), proof });
}
async function verify(check) {
  verifying.value = true;
  issue.value = "";
  try {
    const { data } = await api().post(
      "training/verify-email",
      check ? { code: code.value } : { email: email.value },
      { headers: { "X-Training-Session": String(props.sessionId) } }
    );
    if (check) {
      sent.value = false;
      code.value = "";
      offer(data.proof);
    } else sent.value = true;
  } catch (e) {
    issue.value = e.response?.data?.message || "Email unavailable. You can still offer times in DRDB.";
  } finally {
    verifying.value = false;
  }
}
function chooseTarget() {
  familyId.value = w.value.families.find(f => f.target === studyId.value)?.id || 1;
}
function chooseVisit() {
  when.value = local(usesResponse.value ? w.value.response : visit.value?.time);
  staffId.value = visit.value?.staffId || null;
  reason.value = "";
}
function select(id) {
  if (selected.value !== id) note.value = "";
  selected.value = id;
  if (id === "history") familyId.value = 1;
  if (id === "recruit" && !w.value.curriculum) chooseTarget();
  visitId.value = id === "move" ? 2 : id === "change" ? (w.value.done.move ? 3 : 2) : 1;
  chooseVisit();
}
function act(data) {
  emit("act", data);
}
watch(
  () => w.value.done[selected.value],
  (done, old) => {
    if (old && !done) {
      slots.value = w.value.slots.map(local);
      chooseVisit();
    }
  }
);
watch(familyId, () => {
  note.value = "";
});
watch(
  () => w.value.response,
  () => {
    replaceOffer.value = false;
    if (usesResponse.value) when.value = local(w.value.response);
  }
);
watch(
  () => w.value.revision,
  () => {
    if (!w.value.conflict) replaceOffer.value = false;
    note.value = "";
    reason.value = "";
  }
);
select(nextTask.value?.id || tasks.value[0].id);
</script>
<style scoped>
.lesson {
  background: white;
  border: 1px solid #d6e1ea;
  border-radius: 16px;
  box-shadow: 0 4px 16px #1f406307;
}
.practice {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) minmax(0, 2fr);
  gap: 32px;
}
.step,
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 10px;
  width: 100%;
  text-align: left;
}
.row {
  justify-content: space-between;
  flex-wrap: wrap;
  border-bottom: 1px solid #dce2e8;
}
.step {
  border-radius: 10px;
}
.step.selected {
  background: #dfefec;
  color: #124c49;
  font-weight: 600;
}
.step:disabled {
  opacity: 0.6;
}
small {
  display: block;
  font-size: 13px;
  margin-top: 4px;
}
.note {
  background: #f2f5f8;
  padding: 14px;
  border-radius: 8px;
  overflow-wrap: anywhere;
  margin-bottom: 8px;
}
@media (max-width: 760px) {
  .practice {
    grid-template-columns: 1fr;
    gap: 18px;
  }
  .step {
    padding: 8px;
  }
}
</style>
