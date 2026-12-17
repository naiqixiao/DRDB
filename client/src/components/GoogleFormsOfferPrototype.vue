<template>
  <v-dialog :model-value="true" :persistent="busy" max-width="600" @update:model-value="!$event && $emit('close')">
    <v-card>
      <v-card-title>Offer times with Google Forms</v-card-title>
      <v-card-text>
        <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>
        <template v-if="!offer">
          <p class="mb-4">Enter up to three available times in {{ timeZone }}. Check room availability before offering them.</p>
          <v-text-field v-for="(_, index) in slots" :key="index" v-model="slots[index]"
            :label="`Time ${index + 1}`" type="datetime-local" :disabled="busy" />
        </template>
        <template v-else>
          <v-textarea label="Paste into your email reply" :model-value="replyText" readonly auto-grow />
          <a :href="offer.editUrl" target="_blank" rel="noopener noreferrer">Open form to review responses or close it</a>
        </template>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn :disabled="busy" @click="$emit('close')">Close</v-btn>
        <v-btn v-if="!offer" color="primary" :loading="busy" :disabled="!slots.some(Boolean)"
          @click="createOffer">Create form</v-btn>
        <v-btn v-else color="primary" @click="copyReply">{{ copied ? 'Copied' : 'Copy reply' }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import schedule from '@/services/schedule';

export default {
  props: {
    scheduleId: { type: [Number, String], required: true },
    timeZone: { type: String, required: true },
  },
  emits: ['close'],
  data: () => ({ slots: ['', '', ''], busy: false, copied: false, offer: null, error: '' }),
  computed: {
    replyText() {
      if (!this.offer) return '';
      const choices = this.offer.links.map(({ label, url }) => `${label}\n${url}`).join('\n\n');
      return `Do any of these times work for your study visit? Open your preferred option and submit the form. We'll follow up to confirm your appointment.\n\n${choices}`;
    },
  },
  methods: {
    async createOffer() {
      if (this.busy) return;
      this.busy = true;
      this.error = '';
      try {
        const { data } = await schedule.createGoogleFormOffer(this.scheduleId, this.slots.filter(Boolean));
        this.offer = data;
      } catch (error) {
        this.error = error.response?.data?.message || 'Could not create the Google Form.';
      } finally {
        this.busy = false;
      }
    },
    async copyReply() {
      this.error = '';
      try {
        await navigator.clipboard.writeText(this.replyText);
        this.copied = true;
      } catch {
        this.error = 'Select the reply text and copy it manually.';
      }
    },
  },
};
</script>
