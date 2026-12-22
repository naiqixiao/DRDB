<template>
  <v-card class="ds-card h-100" variant="flat">
    <v-toolbar color="transparent" density="compact" class="px-2">
      <v-icon class="mr-2" :color="color">{{ icon }}</v-icon>
      <span class="text-subtitle-1 font-weight-bold settings-card-title">{{ title }}</span>
      <v-spacer />
      <div class="d-flex align-center ga-2 mr-2"><slot name="actions" /></div>
    </v-toolbar>
    <v-divider />
    <v-card-text><slot /></v-card-text>
  </v-card>
</template>

<script>
export default {
  name: "SettingsCard",
  props: {
    title: { type: String, required: true },
    icon: { type: String, required: true },
    color: { type: String, default: "primary" },
  },
};
</script>

<style scoped>
.settings-card-title {
  font-family: var(--ds-font-family-heading);
  color: rgb(var(--v-theme-primary));
}
</style>
