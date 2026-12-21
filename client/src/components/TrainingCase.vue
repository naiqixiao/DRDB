<template>
  <template v-if="!w.done[id]"
    ><template v-if="id === 'family'">
      <v-text-field label="Fictional parent name" v-model="form.name" />
      <v-btn variant="tonal" :disabled="!form.name?.trim()" @click="form.search = form.name"
        >Check for duplicates</v-btn
      >
      <p v-if="form.search && form.search === form.name" class="my-3">
        {{
          duplicate ? "A record already exists. Choose another fictional name." : "No matching parent found."
        }}
      </p>
      <template v-if="form.search && form.search === form.name && !duplicate">
        <v-select label="Preferred contact" v-model="form.preference" :items="['Phone', 'Email']" />
        <div v-for="(keys, i) in fields" :key="i">
          <h3 class="mb-2">Child {{ i + 1 }}</h3>
          <v-text-field label="Child name" v-model="form[keys[0]]" />
          <v-text-field label="Date of birth" type="date" v-model="form[keys[1]]" />
          <v-text-field label="Home language" v-model="form[keys[2]]" />
        </div>
        <v-textarea label="Conversation note" rows="2" v-model="form.note" />
        <v-btn color="primary" @click="submit('family')">Save family</v-btn>
      </template>
    </template>
    <template v-else-if="id === 'siblings'">
      <div v-for="(child, i) in family.children" :key="i">
        <h3 class="mb-3">{{ family.name }} · {{ child.name }} · {{ child.dob }}</h3>
        <v-select
          label="Study"
          :items="w.studies"
          item-title="name"
          item-value="id"
          v-model="assignments[i].studyId"
          :hint="child.eligibility[assignments[i].studyId] || ''"
          persistent-hint
        />
        <v-select
          label="Experimenter"
          :items="w.staff"
          item-title="name"
          item-value="id"
          v-model="assignments[i].staffId"
        />
        <v-text-field label="Visit time" type="datetime-local" v-model="assignments[i].local" />
      </div>
      <v-textarea label="Combined confirmation draft · practice only" v-model="form.draft" rows="3" />
      <v-btn color="primary" @click="submit('siblings')">Confirm both visits</v-btn>
    </template>
    <template v-else-if="visit">
      <h3>{{ family.name }} · {{ family.children[0].name }}</h3>
      <p class="mb-4">
        #{{ visit.id }} · {{ w.studies.find(s => s.id === visit.studyId)?.name }} ·
        {{ visit.completed ? "Completed" : visit.status }}
        {{ visit.time ? " · " + moment.tz(visit.time, w.zone).format("lll") : "" }}
      </p>
      <v-select
        label="Outcome"
        :items="['Rejected', 'Follow up later', 'Do not contact', 'Completed', 'No Show']"
        v-model="form.status"
      />
      <v-textarea label="Conversation or visit note" v-model="form.note" rows="2" />
      <v-text-field
        v-if="['defer', 'complete', 'missed'].includes(id)"
        type="date"
        label="Next contact date"
        v-model="form.date"
      />
      <v-textarea
        v-if="id === 'complete'"
        label="Thank-you draft · practice only"
        rows="2"
        v-model="form.draft"
      />
      <v-btn color="primary" @click="submit('outcome')">Save outcome</v-btn>
    </template>
  </template>
  <div v-if="w.done[id] && family" class="mt-4 pa-4 bg-grey-lighten-4 rounded-lg">
    <strong
      >{{ family.name }} ·
      {{
        family.preference ||
          (family.blocked
            ? "Do not contact"
            : family.nextContact
            ? "Next contact " + family.nextContact
            : "Open to future invitations")
      }}</strong
    >
    <p v-for="c in family.children" :key="c.name">{{ c.name }} · {{ c.dob }} {{ c.language }}</p>
    <p v-for="note in family.notes" :key="note">{{ note }}</p>
    <p>{{ family.confirmation || visit?.draft }}</p>
  </div>
</template>
<script setup>
import { computed, ref } from "vue";
import moment from "moment-timezone";
const props = defineProps({ w: Object, id: String });
const emit = defineEmits(["act"]);
const fields = [
  ["childName", "dob", "language"],
  ["secondName", "secondDob", "secondLanguage"]
];
const form = ref({});
const assignments = ref([{}, {}]);
const visit = computed(() => props.w.visits.find(v => v.id === props.w.outcomes[props.id]));
const family = computed(() =>
  props.w.families.find(
    f =>
      f.id ===
      (props.id === "siblings"
        ? props.w.siblingId
        : props.id === "family"
        ? props.w.registeredId
        : visit.value?.familyId)
  )
);
const duplicate = computed(() =>
  props.w.families.some(
    f => f.id !== props.w.registeredId && f.name.toLowerCase() === form.value.name.trim().toLowerCase()
  )
);
function submit(action) {
  const input = { ...form.value, scenario: props.id, action };
  if (action === "siblings")
    input.assignments = assignments.value.map(a => ({
      ...a,
      time: a.local ? moment.tz(a.local, props.w.zone).toISOString() : null
    }));
  emit("act", input);
}
</script>
