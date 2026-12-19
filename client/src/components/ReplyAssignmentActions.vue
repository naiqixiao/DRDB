<template>
  <v-btn
    v-if="!item.assigneeId"
    size="small"
    variant="flat"
    color="primary"
    prepend-icon="mdi-account-check-outline"
    :disabled="busy"
    @click="emit('update', item, 'claim')"
  >Claim</v-btn>
  <v-btn
    v-else-if="owned || manager"
    size="small"
    variant="tonal"
    :disabled="busy"
    @click="emit('update', item, 'release')"
  >Release</v-btn>
  <v-menu v-if="manager" max-height="340">
    <template #activator="{ props }">
      <v-btn
        v-bind="props"
        variant="tonal"
        color="primary"
        size="small"
        append-icon="mdi-menu-down"
        :disabled="busy || !assignable.length"
      >Assign</v-btn>
    </template>
    <v-list density="compact" aria-label="Assign reply to a lab member">
      <v-list-item
        v-for="member in assignable"
        :key="member.id"
        :title="member.Name"
        @click="emit('update', item, 'assign', { assigneeId: member.id })"
      />
    </v-list>
  </v-menu>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({
  item: { type: Object, required: true },
  members: { type: Array, required: true },
  manager: Boolean,
  owned: Boolean,
  busy: Boolean,
});
const emit = defineEmits(["update"]);
const assignable = computed(() =>
  props.members.filter(member => member.id !== props.item.assigneeId)
);
</script>
