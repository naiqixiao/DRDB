<template>
  <div v-if="entries.length" style="flex: 1; display: flex; flex-direction: column; gap: 2px; overflow: hidden; min-width: 0; margin-right: 16px">
    <div v-for="(entry, i) in entries" :key="i" :title="entry.message" style="display: flex; align-items: center; gap: 6px; min-width: 0">
      <v-icon :color="entry.success ? 'success' : 'error'" size="14">{{ entry.success ? 'mdi-check-circle-outline' : 'mdi-alert-circle-outline' }}</v-icon>
      <span style="font-size: 0.7rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; color: #555">{{ entry.action }}</span>
      <span style="font-size: 0.65rem; white-space: nowrap; color: #999">{{ entry.time }}</span>
      <v-chip size="x-small" :color="entry.success ? 'success' : 'error'" variant="flat" label style="min-width: 36px; justify-content: center">{{ entry.success ? 'OK' : 'FAIL' }}</v-chip>
    </div>
  </div>
</template>

<script setup>
defineProps({ entries: { type: Array, required: true } });
</script>
