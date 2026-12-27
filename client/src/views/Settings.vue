<template>
  <v-container fluid>
    <ConfirmDlg ref="confirmD" />

    <v-alert v-if="emailSetupError" type="error" variant="tonal" density="compact" class="mb-3">
      {{ emailSetupError }}
    </v-alert>
    <v-alert v-if="setupIssues.length" type="warning" variant="tonal" density="compact" class="mb-3">
      <div class="d-flex align-center flex-wrap ga-2">
        <span>{{ setupIssues.map((issue) => issue.message).join(" ") }}</span>
        <v-spacer />
        <v-btn v-for="issue in setupIssues.filter((i) => i.tab)" :key="issue.tab" size="small" variant="text" @click="openSetup(issue)">{{ issue.action }}</v-btn>
      </div>
    </v-alert>
    <v-alert v-if="store.trainingMode" type="warning" variant="tonal" density="compact" class="mb-3">
      You are in training. Everything here is practice data.
    </v-alert>

    <div class="d-flex align-center flex-wrap ga-2 mb-4 settings-bar">
      <v-tabs v-if="tabs.length > 1" :model-value="tab" color="primary" density="comfortable" show-arrows @update:model-value="selectTab">
        <v-tab v-for="item in tabs" :key="item.id" :value="item.id" :prepend-icon="item.icon">
          {{ item.label }}
          <v-icon v-if="setupIssues.some((issue) => issue.tab === item.id)" end size="10" color="error" icon="mdi-circle" aria-label="Needs setup" />
        </v-tab>
      </v-tabs>
      <v-spacer />
      <v-btn color="primary" variant="outlined" size="small" prepend-icon="mdi-lock-reset" class="mb-1" @click="dialog = true">Change Password</v-btn>
    </div>

    <v-window :model-value="tab">
      <v-window-item value="lab">
        <LabTab :lab-email="labEmail" :can-manage-lab="canManageLab" @connect-google="googleCredentialsURL('lab')" />
      </v-window-item>
      <v-window-item v-if="canManageLab" value="email">
        <EmailTab :key="store.lab" :can-manage-lab="canManageLab" :can-configure="canRunLab" />
      </v-window-item>
      <v-window-item v-if="canRunLab" value="text">
        <LabTextMessages :key="store.lab" :can-test="store.role === 'Admin'" />
      </v-window-item>
      <v-window-item v-if="canRunLab" value="whatsapp">
        <LabWhatsApp :key="store.lab" :can-test="store.role === 'Admin'" />
      </v-window-item>
      <!-- eager: opening Settings also refreshes the lab rules the schedule table reads from the store -->
      <v-window-item v-if="canRunLab" value="automation" eager>
        <AutomationTab :key="store.lab" />
      </v-window-item>
      <v-window-item v-if="canRunLab" value="training">
        <v-row>
          <v-col cols="12" md="6"><TrainingProgress /></v-col>
          <v-col cols="12" md="6"><TrainingAccount /></v-col>
        </v-row>
      </v-window-item>
      <v-window-item v-if="isAdmin" value="system">
        <SystemTab :admin-email="adminEmail" @connect-google="googleCredentialsURL('admin')" />
      </v-window-item>
    </v-window>

    <v-dialog v-model="dialog" max-width="500px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title
          class="d-flex justify-space-between align-center py-4 ds-header-gradient"
        >
          <span
            class="text-h6 font-weight-bold"
            style="font-family: var(--ds-font-family-heading)"
            >Change Password</span
          >
          <v-btn
            icon="mdi-close"
            variant="text"
            density="comfortable"
            @click="close"
          ></v-btn>
        </v-card-title>
        <v-card-text class="pt-6">
          <v-form ref="form" v-model="valid" lazy-validation>
            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
            >
              Current Password
            </div>
            <v-text-field
              v-model="password"
              type="password"
              hide-details
              density="compact"
              variant="outlined"
              class="mb-4"
            ></v-text-field>

            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
            >
              New Password
            </div>
            <v-text-field
              v-model="newPassword"
              type="password"
              :rules="[newPasswordRule]"
              clearable
              variant="outlined"
              density="compact"
              class="mb-4"
            ></v-text-field>

            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
            >
              Confirm New Password
            </div>
            <v-text-field
              v-model="newPasswordVerify"
              type="password"
              :rules="[passwordConfirmationRule]"
              clearable
              variant="outlined"
              density="compact"
            ></v-text-field>
          </v-form>
        </v-card-text>
        <v-card-actions class="px-6 pb-6">
          <v-spacer></v-spacer>
          <v-btn color="grey-darken-1" variant="text" @click="close">Cancel</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            :disabled="
              passwordConfirmationRule !== true ||
              !newPassword ||
              !password ||
              newPasswordRule !== true
            "
            @click="changePassword"
            >Save Password</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="dialogGoogle" max-width="500px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title
          class="d-flex justify-space-between align-center py-4 ds-header-gradient"
        >
          <span
            class="text-h6 font-weight-bold"
            style="font-family: var(--ds-font-family-heading)"
            >Google Authentication</span
          >
        </v-card-title>
        <v-card-text class="pt-6">
          <v-alert
            v-if="emailSetupError"
            type="error"
            variant="tonal"
            class="mb-4"
            density="compact"
          >
            {{ emailSetupError }}
          </v-alert>
          <div class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1">
            Paste Sign-in Code
          </div>
          <div class="text-caption text-muted mb-2 px-1">
            The code is filled in automatically after you approve access in the Google
            window. If that window ends on a page that won't load, copy its full address
            from the address bar and paste it here.
          </div>
          <v-textarea
            variant="outlined"
            no-resize
            rows="2"
            v-model="signInCode"
            hide-details
            density="compact"
          ></v-textarea>
        </v-card-text>
        <v-card-actions class="px-6 pb-6">
          <v-spacer></v-spacer>
          <v-btn color="grey-darken-1" variant="text" @click="closeExtAPIs">Cancel</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            :disabled="!signInCode"
            @click="setAdmin ? setAdminToken() : setLabToken()"
            >Verify Code</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script>
import LabTab from "@/components/settings/LabTab.vue";
import EmailTab from "@/components/settings/EmailTab.vue";
import AutomationTab from "@/components/settings/AutomationTab.vue";
import SystemTab from "@/components/settings/SystemTab.vue";
import LabTextMessages from "@/components/LabTextMessages.vue";
import LabWhatsApp from "@/components/LabWhatsApp.vue";
import TrainingProgress from "@/components/TrainingProgress.vue";
import TrainingAccount from "@/components/TrainingAccount.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import login from "@/services/login";
import externalAPIs from "@/services/externalAPIs";
import { useMainStore } from "@/stores/mainStore";

export default {
  components: { LabTab, EmailTab, AutomationTab, SystemTab, LabTextMessages, LabWhatsApp, TrainingProgress, TrainingAccount, ConfirmDlg },
  setup() {
    const store = useMainStore();
    return { store };
  },
  data() {
    return {
      password: null,
      newPassword: null,
      newPasswordVerify: null,
      dialog: false,
      valid: true,
      dialogGoogle: false,
      setAdmin: false,
      signInCode: null,
      labEmail: "Lab email is not set up yet.",
      adminEmail: "Admin email is not set up yet.",
      emailSetupError: null,
    };
  },
  computed: {
    passwordConfirmationRule() {
      return this.newPassword === this.newPasswordVerify || "Password must match";
    },
    newPasswordRule() {
      return this.newPassword !== this.password || "New password must be different from the current one.";
    },
    canManageLab() {
      return ["Admin", "PI", "PostDoc", "GradStudent", "Lab manager"].includes(this.store.role);
    },
    // Training, automation and email configuration.
    canRunLab() {
      return ["Admin", "PI", "Lab manager"].includes(this.store.role);
    },
    isAdmin() {
      return this.store.role === "Admin";
    },
    tabs() {
      return [
        { id: "lab", label: "Lab", icon: "mdi-domain", show: true },
        { id: "email", label: "Email", icon: "mdi-email-edit-outline", show: this.canManageLab },
        { id: "text", label: "Text messages (Twilio)", icon: "mdi-message-text-outline", show: this.canRunLab },
        { id: "whatsapp", label: "WhatsApp", icon: "mdi-whatsapp", show: this.canRunLab },
        { id: "automation", label: "Automation", icon: "mdi-clock-outline", show: this.canRunLab },
        { id: "training", label: "Training", icon: "mdi-school-outline", show: this.canRunLab },
        { id: "system", label: "System", icon: "mdi-cog-outline", show: this.isAdmin },
      ].filter((item) => item.show);
    },
    // The tab lives in the address (?tab=email) so it can be linked to and survives a reload.
    tab() {
      const wanted = this.$route.query.tab;
      return this.tabs.some((item) => item.id === wanted) ? wanted : "lab";
    },
    setupIssues() {
      const issues = [];
      if (!this.store.labEmailStatus) issues.push({ tab: "lab", message: "Lab email is not set up.", action: "Set up lab email" });
      if (!this.store.adminEmailStatus) {
        issues.push({ tab: this.isAdmin ? "system" : null, message: "Admin email is not set up.", action: "Set up admin email" });
      }
      return issues;
    },
  },
  methods: {
    selectTab(tab) {
      this.$router.replace({ query: { ...this.$route.query, tab } });
    },
    openSetup(issue) {
      if (issue.tab) this.selectTab(issue.tab);
    },
    async changePassword() {
      try {
        const response = await login.changePassword({
          Email: this.store.user,
          Password: this.password,
          newPassword: this.newPassword,
        });
        this.close();
        this.store.setToken(response.data.token);
        this.store.setUser(response.data.user);
        this.store.setUserID(response.data.userID);
        this.store.setLab(response.data.lab);
        this.store.setStudies(response.data.studies);
        this.$refs.confirmD.open("Success", "Your password is successfully changed!", {
          color: "success",
          noconfirm: true,
        });
      } catch (error) {
        this.$refs.confirmD.open(
          "Error",
          "Failed to change password. Please check your current password.",
          { color: "error", noconfirm: true }
        );
      }
    },
    close() {
      this.dialog = false;
      setTimeout(() => {
        this.password = null;
        this.newPassword = null;
        this.newPasswordVerify = null;
      }, 300);
    },
    async googleCredentialsURL(accountType) {
      this.setAdmin = accountType === "admin";
      this.dialogGoogle = true;
      try {
        const credentialsURL = await externalAPIs.googleCredentialsURL();
        window.open(credentialsURL.data, "_blank");
      } catch (error) {
        this.emailSetupError = error.response?.data?.message || "Could not start Google sign-in.";
        console.log(error);
      }
    },
    async setLabToken() {
      try {
        const response = await externalAPIs.setLabToken(this.signInCode);
        this.labEmail = response.data.Email;
        this.store.setLabEmailStatus(true);
        this.store.setLabEmail(this.labEmail);
        this.$refs.confirmD.open("Success", "Lab email account is successfully setup!", {
          color: "success",
          noconfirm: true,
        });
      } catch (error) {
        this.store.setLabEmailStatus(false);
        console.log(error);
      }
      this.closeExtAPIs();
    },
    async setAdminToken() {
      try {
        const response = await externalAPIs.setAdminToken(this.signInCode);
        this.adminEmail = response.data.Email || "admin configured";
        this.$refs.confirmD.open(
          "Success",
          "Admin email account is successfully setup!",
          { color: "success", noconfirm: true }
        );
        this.store.setAdminEmailStatus(true);
      } catch (error) {
        this.store.setAdminEmailStatus(false);
        console.log(error);
      }
      this.closeExtAPIs();
    },
    closeExtAPIs() {
      this.dialogGoogle = false;
      this.signInCode = null;
    },
    handleOAuthMessage(event) {
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === "GOOGLE_OAUTH_CODE" && event.data.code) {
        this.signInCode = event.data.code;
        if (this.setAdmin) this.setAdminToken();
        else this.setLabToken();
      }
    },
  },
  watch: {
    dialog(val) {
      val || this.close();
    },
    dialogGoogle(val) {
      val || this.closeExtAPIs();
    },
  },
  beforeUnmount() {
    window.removeEventListener("message", this.handleOAuthMessage);
  },
  async mounted() {
    window.addEventListener("message", this.handleOAuthMessage);
    this.emailSetupError = null;
    try {
      const profile = await externalAPIs.googleGetEmailAddress();
      if (profile.data) {
        this.emailSetupError = profile.data.error || null;
        const hasLabEmail = !!profile.data.labEmail;
        const hasAdminEmail = !!profile.data.adminEmail;
        const hasAdminToken = !!profile.data.adminEmailConfigured;
        const adminFetchFailed = !!profile.data.adminEmailFetchError;

        if (hasLabEmail) {
          this.labEmail = profile.data.labEmail;
          this.store.setLabEmailStatus(true);
          this.store.setLabEmail(profile.data.labEmail);
        } else {
          this.labEmail = "Lab email is not set up yet.";
          this.store.setLabEmailStatus(false);
          this.store.setLabEmail(null);
        }

        if (hasAdminEmail) {
          this.adminEmail = profile.data.adminEmail;
          this.store.setAdminEmailStatus(true);
        } else if (hasAdminToken) {
          this.adminEmail =
            "Admin token is configured, but Gmail verification is unavailable.";
          this.store.setAdminEmailStatus(true);
          if (adminFetchFailed && !this.emailSetupError) {
            this.emailSetupError =
              "Admin email token exists, but Gmail could not be reached to verify the address.";
          }
        } else {
          this.adminEmail = "Admin email is not set up yet.";
          this.store.setAdminEmailStatus(false);
        }
      }
    } catch (error) {
      this.emailSetupError = "Failed to connect to the server's Google API service.";
      console.log("Could not load email profile:", error);
    }
  },
};
</script>

