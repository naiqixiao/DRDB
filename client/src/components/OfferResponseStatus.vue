<template>
  <div class="offer-response py-1">
    <v-chip size="small" variant="tonal" :color="color">{{ label }}</v-chip>
    <div v-if="details" class="mt-1 font-weight-medium">{{ details }}</div>
  </div>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({ offer: { type: Object, required: true } });
const details = computed(() => props.offer.responded && (props.offer.chosenTime || props.offer.preferredText));
const color = computed(() => !props.offer.responded ? "warning" : props.offer.selected ? "success" : "info");
const label = computed(() => {
  const offer = props.offer;
  if (!offer.responded) return "Waiting for parent";
  if (offer.selected) return "Family chose a time";
  if (offer.preferredText) return "Family suggested a time";
  return offer.selected === false ? "No times worked" : "Form received";
});
</script>

<style scoped>
.offer-response {
  max-width: 26rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
