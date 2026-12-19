<template>
  <v-card class="ds-card h-100 d-flex flex-column notes-card" variant="flat">
    <ConfirmDlg ref="confirmD" />
    <v-tabs v-model="tab" color="primary" bg-color="grey-lighten-4" grow class="compact-tabs">
      <v-tab value="notes">
        <v-icon start size="small" class="tab-icon">mdi-format-list-bulleted</v-icon>
        Notes
      </v-tab>
      <v-tab value="emails">
        <v-icon start size="small" class="tab-icon">mdi-email-outline</v-icon>
        Emails
      </v-tab>
      <v-tab value="conv">
        <v-icon start size="small" class="tab-icon">mdi-forum</v-icon>
        Conv.
      </v-tab>
    </v-tabs>

    <v-window v-model="tab" class="tabs-items flex-grow-1 h-100">
      <v-window-item value="notes" class="h-100">
        <v-container class="h-100 pa-2 d-flex flex-column">
          <v-textarea 
            class="conv-textarea flex-grow-1 d-flex flex-column h-100" 
            label="Notes about the family." 
            variant="outlined"
            no-resize 
            hide-details
            v-model="newNotes" 
            :disabled="!familyId" 
            @update:model-value="saveNotes"
          ></v-textarea>
        </v-container>
      </v-window-item>

      <v-window-item value="emails" class="h-100">
        <div class="h-100 d-flex flex-column pa-2">
          <div class="d-flex align-center flex-shrink-0 mb-1">
            <div class="text-caption text-muted text-truncate" :title="emails.addresses.join(', ')">
              <template v-if="emails.addresses.length">{{ emails.addresses.join(", ") }}</template>
              <template v-else-if="emails.loaded">No email address on file.</template>
            </div>
            <v-spacer />
            <v-btn
              icon="mdi-refresh"
              variant="text"
              size="small"
              :loading="emails.loading && !emails.messages.length"
              :disabled="!familyId || emails.loading"
              title="Reload from Gmail"
              @click="loadEmails(true)"
            />
          </div>

          <v-alert v-if="emails.error" type="warning" variant="tonal" density="compact" class="mb-2 flex-shrink-0">
            {{ emails.error }}
          </v-alert>

          <div class="flex-grow-1 email-list" style="min-height: 0; overflow-y: auto">
            <v-list density="compact" class="py-0">
              <v-list-item
                v-for="message in emails.messages"
                :key="message.id"
                :href="gmailLink(message)"
                target="_blank"
                rel="noopener"
                class="email-item px-2 py-2"
              >
                <div class="d-flex align-center text-caption text-muted">
                  <v-icon
                    size="16"
                    class="mr-1"
                    :color="message.direction === 'sent' ? 'primary' : 'success'"
                    :icon="message.direction === 'sent' ? 'mdi-email-arrow-right-outline' : 'mdi-email-arrow-left-outline'"
                  />
                  <span class="text-truncate">{{ message.direction === "sent" ? "Lab" : message.from }}</span>
                  <v-spacer />
                  <span class="flex-shrink-0 ml-2">{{ shortDate(message.date) }}</span>
                </div>
                <div class="text-body-2 text-truncate" :class="{ 'font-weight-bold': message.unread }">
                  {{ message.subject }}
                </div>
                <div class="text-caption text-muted email-snippet">{{ decode(message.snippet) }}</div>
              </v-list-item>
            </v-list>

            <div v-if="emails.loading" class="d-flex justify-center py-4">
              <v-progress-circular indeterminate size="24" color="primary" />
            </div>
            <div
              v-else-if="emails.loaded && !emails.messages.length && !emails.error && emails.addresses.length"
              class="text-body-2 text-muted text-center py-6"
            >
              No emails with this family in the lab's Gmail.
            </div>
            <div v-if="emails.nextPageToken && !emails.loading" class="d-flex justify-center py-2">
              <v-btn variant="text" size="small" @click="loadEmails(false)">Load older emails</v-btn>
            </div>
          </div>
        </div>
      </v-window-item>

      <v-window-item value="conv" class="h-100">
        <v-container class="h-100 pa-2 d-flex flex-column">
          <div class="flex-grow-1" style="position: relative; min-height: 0;">
            <div style="position: absolute; top: 0; bottom: 0; left: 0; right: 0;">
              <v-data-table 
                :headers="headers" 
                :items="Conversation" 
                class="elevation-1 h-100 d-flex flex-column"
                fixed-header
                height="100%"
                items-per-page="-1"
                hide-default-footer
                no-data-text="No conversation is stored."
              >
                <!-- eslint-disable-next-line vue/valid-v-slot -->
                <template #item.Time="{ item }">
                  <DateDisplay :date="item.Time" format="short" />
                </template>
                <!-- eslint-disable-next-line vue/valid-v-slot -->
                <template #item.Conversation="{ item }">
                  <div class="text-start">{{ item.Conversation }}</div>
                </template>
                <!-- eslint-disable-next-line vue/valid-v-slot -->
                <template #item.actions="{ item }">
                  <v-btn icon="mdi-delete" variant="text" size="small" @click="deleteItem(item)"></v-btn>
                </template>
              </v-data-table>
            </div>
          </div>
          
          <div class="flex-shrink-0 mt-2">
            <v-textarea 
              class="conv-textarea-small" 
              label="Conversation with parents" 
              variant="outlined" 
              no-resize 
              rows="3" 
              hide-details
              v-model="conv" 
              :disabled="!familyId" 
              append-inner-icon="mdi-send" 
              @click:append-inner="submitConversation"
              @keydown.enter.prevent="submitConversation"
            ></v-textarea>
          </div>
        </v-container>
      </v-window-item>
    </v-window>
  </v-card>
</template>

<script>
import DateDisplay from "@/components/DateDisplay.vue";
import conversation from "@/services/conversation";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import familyEmails from "@/services/familyEmails";

const emptyEmails = () => ({
  account: "",
  addresses: [],
  messages: [],
  nextPageToken: null,
  loading: false,
  loaded: false,
  error: "",
});

export default {
  name: "NotesConversation",
  components: {
    DateDisplay,
    ConfirmDlg
  },
  props: {
    Conversation: {
      type: Array,
      default: () => [],
    },
    notes: String,
    familyId: Number,
  },
  emits: ["updateNotes"],
  data() {
    return {
      tab: "notes",
      conv: "",
      newNotes: this.notes || "",
      emails: emptyEmails(),
      emailRequest: 0,
      headers: [
        { title: "Time", align: "center", key: "Time", sortable: false, width: "25%" },
        { title: "Conversation", align: "center", key: "Conversation", sortable: false, width: "67%" },
        { title: "", align: "center", key: "actions", sortable: false, width: "8%" },
      ],
    };
  },
  methods: {
    async loadEmails(reset) {
      if (!this.familyId) return;
      if (reset) this.emails = emptyEmails();
      const request = ++this.emailRequest;
      const familyId = this.familyId;
      this.emails.loading = true;
      this.emails.error = "";
      try {
        const { data } = await familyEmails.list(familyId, reset ? null : this.emails.nextPageToken);
        if (request !== this.emailRequest) return;
        this.emails.account = data.account || "";
        this.emails.addresses = data.addresses || [];
        this.emails.messages.push(...(data.messages || []));
        this.emails.nextPageToken = data.nextPageToken || null;
      } catch (error) {
        if (request !== this.emailRequest) return;
        this.emails.error = error.response?.data?.message || "Couldn't load emails from Gmail.";
      } finally {
        if (request === this.emailRequest) {
          this.emails.loading = false;
          this.emails.loaded = true;
        }
      }
    },
    gmailLink(message) {
      const account = encodeURIComponent(this.emails.account);
      return `https://mail.google.com/mail/u/?authuser=${account}#all/${message.threadId}`;
    },
    shortDate(value) {
      const date = new Date(value);
      const sameYear = date.getFullYear() === new Date().getFullYear();
      return date.toLocaleDateString(undefined, sameYear
        ? { month: "short", day: "numeric" }
        : { year: "numeric", month: "short", day: "numeric" });
    },
    decode(text) {
      return new DOMParser().parseFromString(text || "", "text/html").documentElement.textContent;
    },
    async submitConversation() {
      if (!this.conv.trim()) return;
      const newConversation = {
        FK_Family: this.familyId,
        Conversation: this.conv,
        Time: new Date().toISOString(),
      };

      try {
        const result = await conversation.create(newConversation);
        newConversation.id = result.data.id;

        this.conv = "";
        this.Conversation.push(newConversation);
        console.log("Conversation added!");
      } catch (error) {
        console.error("Conversation failed!", error);
      }
    },

    saveNotes() {
      this.$emit("updateNotes", this.newNotes);
    },

    async deleteItem(item) {
      const index = this.Conversation.indexOf(item);
      if (!(await this.$refs.confirmD.open('Confirm Delete', 'Are you sure you want to delete this conversation record?'))) {
        return;
      }
      try {
        await conversation.delete({ id: item.id });
        this.Conversation.splice(index, 1);
        console.log("conversation deleted.");
      } catch (error) {
        console.error(error);
      }
    },
  },
  watch: {
    tab(val) {
      if (val === "emails" && !this.emails.loaded && !this.emails.loading) this.loadEmails(true);
    },
    familyId(val) {
      this.emailRequest++;
      this.emails = emptyEmails();
      if (val && this.tab === "emails") this.loadEmails(true);
      if (val) {
        this.newNotes = this.notes;
      } else {
        this.newNotes = "";
      }
    },
    notes(val) {
      if (this.familyId) {
        this.newNotes = val;
      }
    }
  },
};
</script>

<style scoped>
:deep(.v-window__container) {
  height: 100%;
}
:deep(.v-window-item) {
  height: 100%;
}
:deep(.conv-textarea .v-input__control) {
  height: 100%;
  display: flex;
  flex-direction: column;
}
:deep(.conv-textarea .v-field) {
  height: 100%;
}
.email-item {
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.email-item :deep(.v-list-item__content) {
  min-width: 0;
}
.email-snippet {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.compact-tabs :deep(.v-tab) {
  min-width: 0;
  padding: 0 6px;
}
/* The right column is narrow on Family; drop tab icons when space runs out. */
@container (max-width: 300px) {
  .tab-icon {
    display: none;
  }
}
.notes-card {
  container-type: inline-size;
}
</style>
