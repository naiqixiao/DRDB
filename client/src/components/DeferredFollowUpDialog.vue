<template>
  <v-dialog :model-value="modelValue" :persistent="saving" max-width="520"
    @update:model-value="$emit('update:modelValue', $event)">
    <v-card>
      <v-card-title>{{ target?.DeferredUntil ? "Manage deferred follow-up" : "Defer follow-up" }}</v-card-title>
      <v-card-text>
        <p class="text-body-2 mb-3">
          The invitation stays open. Once the follow-up is due, the researcher who last updated it (or the lab account, if they have left) gets a daily reminder.
        </p>
        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
        <v-text-field v-model="date" type="date" label="Follow-up date" variant="outlined"
          density="compact" hide-details class="mb-3" :min="minDate" :max="maxDate" :disabled="saving" />
        <v-textarea v-model="note" label="Follow-up note (optional)" variant="outlined"
          density="compact" rows="2" no-resize hide-details :maxlength="2000" :disabled="saving" />
      </v-card-text>
      <v-card-actions class="flex-wrap">
        <v-btn v-if="target?.DeferredUntil" variant="text" color="error" :disabled="saving"
          @click="save('remove')">Remove deferral</v-btn>
        <v-btn v-if="target?.DeferredUntil" variant="tonal" :disabled="saving"
          @click="save('attempt')">Mark follow-up attempted</v-btn>
        <v-spacer />
        <v-btn variant="text" :disabled="saving" @click="$emit('update:modelValue', false)">Cancel</v-btn>
        <v-btn color="primary" variant="elevated" :loading="saving" :disabled="!date || date < minDate || date > maxDate"
          @click="save('edit')">Save</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import moment from "moment-timezone";
import schedule from "@/services/schedule";
import { useMainStore } from "@/stores/mainStore";

export default {
  props: {
    modelValue: Boolean,
    target: Object,
  },
  emits: ["update:modelValue", "saved"],
  setup() {
    return { store: useMainStore() };
  },
  data: () => ({ date: "", note: "", minDate: "", maxDate: "", saving: false, error: "" }),
  watch: {
    modelValue(open) {
      if (!open) return;
      const now = moment.tz(this.store.timeZone || "America/Toronto");
      this.minDate = now.format("YYYY-MM-DD");
      this.maxDate = now.add(365, "days").format("YYYY-MM-DD");
      this.date = this.target?.DeferredUntil || "";
      this.note = this.target?.DeferredNote || "";
      this.error = "";
    },
  },
  methods: {
    async save(action) {
      if (!this.target || this.saving) return;
      this.saving = true;
      this.error = "";
      try {
        const editing = action === "edit";
        const { data } = await schedule.defer({
          id: this.target.id,
          DeferredUntil: editing ? this.date : null,
          DeferredNote: editing ? this.note : null,
          ExpectedDeferredUntil: this.target.DeferredUntil || null,
          ExpectedDeferredNote: this.target.DeferredNote || null,
          Attempted: action === "attempt",
        });
        this.$emit("saved", data);
        this.$emit("update:modelValue", false);
      } catch (error) {
        this.error = error.response?.data?.message || "Could not save the deferred follow-up.";
      } finally {
        this.saving = false;
      }
    },
  },
};
</script>
