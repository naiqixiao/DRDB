<template>
  <div class="d-flex align-center justify-end flex-wrap ga-2 px-2 pt-2 text-caption text-medium-emphasis">
    <span>{{ range }}</span>
    <v-pagination
      :model-value="page"
      :length="pages"
      :total-visible="5"
      density="compact"
      size="small"
      :disabled="pages < 2"
      @update:model-value="$emit('update:page', $event)"
    />
  </div>
</template>

<script>
export const PAGE_ROWS = 5;
</script>

<script setup>
import { computed } from "vue";

const props = defineProps({
  page: { type: Number, required: true },
  total: { type: Number, required: true },
  label: { type: String, default: "items" },
});
defineEmits(["update:page"]);

const pages = computed(() => Math.max(1, Math.ceil(props.total / PAGE_ROWS)));
const range = computed(() => {
  if (!props.total) return `0 ${props.label}`;
  const first = (props.page - 1) * PAGE_ROWS + 1;
  return `${first}–${Math.min(props.page * PAGE_ROWS, props.total)} of ${props.total} ${props.label}`;
});
</script>
