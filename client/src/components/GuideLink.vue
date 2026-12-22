<template>
  <v-btn v-if="practice" v-bind="$attrs" :aria-label="accessibleName" @click="open = true">{{ label }}</v-btn>
  <v-btn v-else v-bind="$attrs" :href="href" target="_blank" rel="noopener"
    :aria-label="accessibleName + ' (opens in a new tab)'">{{ label }}</v-btn>
  <v-dialog v-if="practice" v-model="open" :aria-label="title" max-width="1050">
    <v-card>
      <v-toolbar density="compact" color="transparent">
        <v-toolbar-title>{{ title }}</v-toolbar-title>
        <v-btn icon="mdi-close" aria-label="Close guide" @click="open = false" />
      </v-toolbar>
      <iframe :title="title" :src="href" sandbox style="height: 72dvh; border: 0" />
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, inject, ref } from "vue";
defineOptions({ inheritAttrs: false });
const props = defineProps({
  file: { type: String, default: "index.html" },
  label: { type: String, default: "Guides" },
  title: { type: String, default: "DRDB researcher guides" }
});
const accessibleName = computed(() => props.label + " · " + props.title);
const href = computed(() => import.meta.env.BASE_URL + "guides/" + props.file);
// The sandboxed practice workspace cannot open new tabs.
const practice = inject("practiceInbox", null);
const open = ref(false);
</script>
