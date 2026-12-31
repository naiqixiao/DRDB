<template>
  <v-container
    fluid
    class="fill-height pa-0"
    style="background-color: var(--ds-field-bg)"
  >
    <ConfirmDlg ref="confirmD" />

    <v-row no-gutters class="fill-height">
      <v-col
        cols="12"
        md="4"
        class="d-flex flex-column justify-center align-center bg-white elevation-4"
        style="z-index: 2"
      >
        <div style="width: 100%; max-width: 400px" class="px-6">
          <div class="text-center mb-8">
            <img
              :src="branding.logoUrl"
              :alt="`${branding.loginHeading} Logo`"
              :class="{ 'login-logo-frame': isGifLogo }"
              height="180"
              class="mb-4"
            />
            <h1
              class="text-h4 font-weight-bold mb-2"
              style="
                font-family: var(--ds-font-family-heading);
                color: var(--color-primary);
              "
            >
              {{ branding.loginHeading }}
            </h1>
            <p class="text-body-1 text-muted">{{ branding.loginSubheading }}</p>
          </div>

          <v-alert v-if="resetCount" type="success" variant="tonal" class="mb-4" closable>
            Passwords reset for {{ resetCount }} accounts. Sign in with your new Admin password.
          </v-alert>
          <v-alert
            v-if="error"
            type="error"
            variant="tonal"
            density="compact"
            class="mb-6"
            border="start"
            closable
          >
            {{ error }}
          </v-alert>

          <v-form ref="formLogin" v-model="validLogin" lazy-validation>
            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
            >
              Email Address
            </div>
            <v-text-field
              v-model="email"
              :rules="[(v) => !!v || 'Email is required']"
              prepend-inner-icon="mdi-email-outline"
              variant="outlined"
              density="comfortable"
              placeholder="name@mcmaster.ca"
              class="mb-2"
            ></v-text-field>

            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
            >
              Password
            </div>
            <v-text-field
              v-model="password"
              type="password"
              :rules="[(v) => !!v || 'Password is required']"
              prepend-inner-icon="mdi-lock-outline"
              variant="outlined"
              density="comfortable"
              placeholder="••••••••"
              @keydown.enter="login"
            ></v-text-field>

            <v-btn
              block
              size="large"
              color="#F59E0B"
              class="text-white font-weight-bold mt-6"
              style="letter-spacing: 0.5px"
              :disabled="!validLogin || !email"
              :loading="store.loadingStatus"
              @click.stop="login"
            >
              Sign In
            </v-btn>
          </v-form>

          <div class="text-center mt-6">
            <v-btn
              variant="text"
              size="small"
              color="primary"
              @click="resetPassword"
              :disabled="!email"
              class="text-none"
            >
              Forgot your password?
            </v-btn>
          </div>

          <v-divider class="my-6"></v-divider>

          <div class="text-center">
            <p class="text-caption text-muted mb-2">First time using the system?</p>
            <v-btn
              variant="outlined"
              size="small"
              color="secondary"
              prepend-icon="mdi-book-open-page-variant"
              href="https://babylab.mcmaster.ca/guides/drdb.html"
              target="_blank"
            >
              Read the Handbook
            </v-btn>
            <GuideLink label="Browse guides" variant="text" color="primary" size="small" />
          </div>

          <div class="text-center mt-8" style="opacity: 0.8">
            <p class="text-caption text-muted mb-1" style="font-size: 0.75rem !important">
              Developed by Dr.
              <a href="https://experts.mcmaster.ca/people/xiaon8" target="_blank"
                >Gabriel (Naiqi) Xiao</a
              >.
            </p>
            <p class="text-caption text-muted mb-1" style="font-size: 0.75rem !important">
              Supported by the Canada Foundation for Innovation (CFI), Natural Sciences
              and Engineering Research Council of Canada (NSERC), Social Sciences and
              Humanities Research Council (SSHRC), and McMaster University
            </p>
            <p class="text-caption text-muted" style="font-size: 0.75rem !important">
              Version 3.4.3
            </p>
          </div>
        </div>
      </v-col>

      <v-col
        v-if="mdAndUp"
        cols="12"
        md="8"
        class="bg-grey-lighten-4 d-none d-md-flex flex-column pa-8"
        style="overflow-y: auto; height: 100vh"
      >
        <v-container style="max-width: 900px">
          <h2
            class="text-h5 font-weight-bold mb-6 text-primary"
            style="font-family: var(--ds-font-family-heading)"
          >
            System Overview
          </h2>

          <v-row>
            <v-col v-if="branding.holidayMode || (brandingReady && parking.parkingEnabled && parking.parkingOnLogin)" cols="12">
              <section v-if="branding.holidayMode" class="break-banner mb-6">
                <h3>enjoy the break!</h3>
                <svg aria-hidden="true" viewBox="0 0 190 160" fill="none">
                  <g transform="translate(95 80) rotate(9)">
                    <path
                      v-for="n in 16"
                      :key="n"
                      :transform="`rotate(${n * 22.5})`"
                      d="M0 -59v-11"
                      stroke="#f99c34"
                      stroke-width="6"
                      stroke-linecap="round"
                    />
                    <circle r="50" fill="#ffcf49" />
                    <path
                      d="M-41 -13h35v6a17 17 0 0 1-34 0z M6 -13h35l-1 6a17 17 0 0 1-34 0z"
                      fill="#163660"
                      stroke="#163660"
                      stroke-width="3"
                      stroke-linejoin="round"
                    />
                    <path
                      d="M-6 -7q6 -5 12 0 M-13 21q13 14 26 0"
                      stroke="#163660"
                      stroke-width="4"
                      stroke-linecap="round"
                    />
                    <path
                      d="M-31 0l7 -7 M16 0l7 -7"
                      stroke="#aee9ff"
                      stroke-width="3"
                      stroke-linecap="round"
                    />
                  </g>
                  <path
                    d="M5 132a13 13 0 0 1 14-13 23 23 0 0 1 45 3 12 12 0 0 1 11 10Z
                    M135 40a10 10 0 0 1 10-10 16 16 0 0 1 31 1 9 9 0 0 1 10 9Z"
                    fill="white"
                  />
                </svg>
              </section>
              <v-card v-else class="ds-card mb-6" variant="flat">
                <v-toolbar
                  color="transparent"
                  density="compact"
                  class="px-2 border-bottom"
                >
                  <v-icon class="mr-2" color="primary">mdi-car-clock</v-icon>
                  <span
                    class="text-subtitle-1 font-weight-bold"
                    style="
                      font-family: var(--ds-font-family-heading);
                      color: rgb(var(--v-theme-primary));
                    "
                    >Upcoming In-Person Visits</span
                  >
                </v-toolbar>
                <v-card-text>
                  <ParkingBoard public-view />
                </v-card-text>
              </v-card>
            </v-col>

            <v-col cols="12">
              <v-card class="ds-card mb-6" variant="flat">
                <v-toolbar
                  color="transparent"
                  density="compact"
                  class="px-2 border-bottom"
                >
                  <v-icon class="mr-2" color="primary">mdi-chart-bar</v-icon>
                  <span
                    class="text-subtitle-1 font-weight-bold"
                    style="
                      font-family: var(--ds-font-family-heading);
                      color: rgb(var(--v-theme-primary));
                    "
                    >Global Recruitment Stats</span
                  >
                </v-toolbar>
                <v-card-text class="d-flex justify-center py-6" style="overflow-x: auto">
                  <HistogramChart />
                </v-card-text>
              </v-card>
            </v-col>

            <v-col cols="12">
              <v-card class="ds-card" variant="flat">
                <v-toolbar
                  color="transparent"
                  density="compact"
                  class="px-2 border-bottom"
                >
                  <v-icon class="mr-2" color="primary">mdi-text-box-outline</v-icon>
                  <span
                    class="text-subtitle-1 font-weight-bold"
                    style="
                      font-family: var(--ds-font-family-heading);
                      color: rgb(var(--v-theme-primary));
                    "
                    >Release Notes</span
                  >
                </v-toolbar>
                <v-card-text>
                  <div class="release-notes-container" v-html="releaseNote"></div>
                </v-card-text>
              </v-card>
            </v-col>
          </v-row>
        </v-container>
      </v-col>
    </v-row>

    <v-dialog v-model="dialog" max-width="500px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title
          class="d-flex justify-space-between align-center py-4 ds-header-gradient"
        >
          <span
            class="text-h6 font-weight-bold"
            style="font-family: var(--ds-font-family-heading)"
            >Welcome! Set your password</span
          >
        </v-card-title>
        <v-card-text class="pt-6">
          <v-form ref="form" v-model="valid" lazy-validation>
            <div v-if="!changeTemporaryPassword" class="mb-4">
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
                placeholder="Enter current password"
              ></v-text-field>
            </div>

            <div class="mb-4">
              <div
                class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
              >
                New Password
              </div>
              <v-text-field
                v-model="newPassword"
                type="password"
                hide-details
                variant="outlined"
                density="compact"
                placeholder="Create new password"
              ></v-text-field>
            </div>

            <div class="mb-2">
              <div
                class="text-caption font-weight-bold text-uppercase text-muted mb-1 px-1"
              >
                Confirm Password
              </div>
              <v-text-field
                v-model="newPasswordVerify"
                type="password"
                :rules="[passwordConfirmationRule]"
                variant="outlined"
                density="compact"
                placeholder="Confirm new password"
              ></v-text-field>
            </div>
          </v-form>
        </v-card-text>
        <v-card-actions class="px-6 pb-6">
          <v-spacer></v-spacer>
          <v-btn
            color="grey-darken-1"
            variant="text"
            class="text-none"
            @click="dialog = false"
            >Cancel</v-btn
          >
          <v-btn
            color="primary"
            variant="flat"
            class="text-none font-weight-bold"
            :disabled="passwordConfirmationRule !== true || !newPassword"
            :loading="store.loadingStatus"
            @click="changePassword"
            >Confirm</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script>
import GuideLink from "@/components/GuideLink.vue";
import login from "@/services/login";
import testingRoom from "@/services/testingRoom";
import externalAPIs from "@/services/externalAPIs";
import { defineAsyncComponent } from "vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import { useDisplay } from "vuetify";
import { useMainStore } from "@/stores/mainStore";
import { marked } from "marked";
import { parking } from "@/services/parking";
import brandingService, { DEFAULT_BRANDING } from "@/services/branding";

export default {
  components: {
    GuideLink,
    ConfirmDlg,
    HistogramChart: defineAsyncComponent(() => import("@/components/HistogramChart.vue")),
    ParkingBoard: defineAsyncComponent(() => import("@/components/ParkingBoard.vue")),
  },
  setup() {
    const store = useMainStore();
    const { mdAndUp } = useDisplay();
    return { parking, store, mdAndUp };
  },
  data() {
    return {
      resetCount: 0,
      email: null,
      password: null,
      newPassword: null,
      newPasswordVerify: null,
      error: null,
      dialog: false,
      changeTemporaryPassword: false,
      valid: true,
      validLogin: false,
      releaseNote: "Loading release notes...",
      branding: { ...DEFAULT_BRANDING },
      brandingReady: false,
    };
  },
  async mounted() {
    this.resetCount = Number(sessionStorage.getItem("drdb.resetCount"));
    sessionStorage.removeItem("drdb.resetCount");
    const labFromQuery = Number(this.$route?.query?.lab);
    const labId =
      Number.isInteger(labFromQuery) && labFromQuery > 0 ? labFromQuery : null;

    this.branding = await brandingService.loadPublicBranding(labId);
    this.brandingReady = true;
    brandingService.applyBrandingToDocument(this.branding);

    try {
      const response = await fetch("/CHANGELOG.md");
      if (response.ok) {
        const text = await response.text();
        this.releaseNote = marked.parse(text);
      } else {
        this.releaseNote = "Failed to load release notes.";
      }
    } catch (e) {
      this.releaseNote = "Failed to load release notes.";
      console.error(e);
    }
  },
  methods: {
    // Return to the page that sent the user here (for example an email link),
    // but only to an in-app path.
    afterLoginRoute() {
      const target = this.$route.query.redirect;
      if (
        typeof target === "string" &&
        /^\/[^/\\]/.test(target) &&
        !/^\/(setup)?(\?|$)/.test(target)
      ) {
        const route = this.$router.resolve(target);
        if (route.matched.length && !["Login", "Setup Wizard"].includes(route.name))
          return route.fullPath;
      }
      return { name: "Family information" };
    },

    async login() {
      const { valid } = await this.$refs.formLogin.validate();
      if (valid) {
        this.store.setLoadingStatus(true);
        try {
          const response = await login.login({
            Email: this.email,
            Password: this.password,
          });
          this.error = null;

          this.store.setToken(response.data.token);
          this.store.setUser(response.data.user);
          this.store.setName(response.data.name);
          this.store.setUserID(response.data.userID);
          this.store.setLab(response.data.lab);
          this.store.setStudies(response.data.studies);
          this.store.setRole(response.data.role);
          this.store.setLabEmail(response.data.labEmail);
          this.store.setLabName(response.data.labName);
          this.store.setTimeZone(response.data.timeZone);
          this.store.setZoomLink(response.data.ZoomLink);
          this.store.setEmailOpening(response.data.emailOpening);
          this.store.setEmailClosing(response.data.emailClosing);
          this.store.setTYEmailClosing(response.data.TYEmail);
          this.store.setLocation(response.data.location);
          this.store.setTransportationInstructions(
            response.data.transportationInstructions
          );

          const resolvedBranding = await brandingService.loadPublicBranding(
            response.data.lab
          );
          brandingService.applyBrandingToDocument(resolvedBranding);

          try {
            const testingRooms = await testingRoom.search(this.store.lab);
            this.store.setTestingRooms(testingRooms.data);
          } catch (e) {
            console.log("Could not load testing rooms", e);
          }

          this.store.setTemporaryPassword(response.data.temporaryPassword || false);
          if (response.data.isFirstRun !== undefined) {
            this.store.setIsFirstRun(response.data.isFirstRun);
          }

          if (response.data.temporaryPassword && response.data.isFirstRun) {
            // Force them into the first-time Setup Wizard
            this.$router.push({ name: "Setup Wizard" });
          } else if (response.data.temporaryPassword && !response.data.isFirstRun) {
            // Just a forgot-password flow, keep inline dialog
            this.changeTemporaryPassword = response.data.temporaryPassword;
            this.dialog = true;
          } else {
            try {
              const profile = await externalAPIs.googleGetEmailAddress();
              const hasLabEmail = !!profile?.data?.labEmail;
              const hasAdminEmail = !!profile?.data?.adminEmail;
              const hasAdminToken = !!profile?.data?.adminEmailConfigured;
              this.store.setLabEmailStatus(hasLabEmail);
              // A saved admin OAuth token means the account remains configured even
              // when Gmail cannot temporarily resolve its profile address. This
              // matches the Settings view and avoids showing a false "not set up"
              // warning after a transient Gmail API failure.
              this.store.setAdminEmailStatus(hasAdminEmail || hasAdminToken);
            } catch (e) {
              this.store.setLabEmailStatus(false);
              this.store.setAdminEmailStatus(false);
              console.log("Could not load google profile", e);
            }
            this.$router.push(this.afterLoginRoute());
          }
        } catch (error) {
          this.error = error.response ? error.response.data.error : error.message;
          if (error.response && [500, 502].includes(error.response.status)) {
            this.$refs.confirmD.open(
              "Server Error",
              "The backend server is not running properly. Ask the administrator to fix this issue.",
              { color: "error", noconfirm: true }
            );
          }
        }
        this.store.setLoadingStatus(false);
      }
    },
    async resetPassword() {
      if (this.email) {
        try {
          const { data } = await login.resetPassword({ Email: this.email });
          this.$refs.confirmD.open(
            "Check your email",
            `Temporary password sent to ${this.email}. Use it within an hour. ${data.forced ? "Your previous password no longer works." : "Your current password works until then."}`,
            { color: "success", noconfirm: true }
          );
          this.email = null;
          this.password = null;
          this.error = null;
        } catch (error) {
          this.error = error.response ? error.response.data.error : error.message;
        }
      } else {
        this.$refs.confirmD.open(
          "Validation",
          "Please enter your email to reset your password.",
          { color: "warning", noconfirm: true }
        );
      }
    },
    async changePassword() {
      this.store.setLoadingStatus(true);
      try {
        const response = await login.changePassword({
          Email: this.email,
          Password: this.password,
          newPassword: this.newPassword,
        });

        this.store.setToken(response.data.token);
        // The session renews on activity only once this flag is cleared.
        this.store.setTemporaryPassword(false);
        this.store.setUser(response.data.user);
        this.store.setName(response.data.name);
        this.store.setUserID(response.data.userID);
        this.store.setLab(response.data.lab);
        this.store.setStudies(response.data.studies);
        this.store.setRole(response.data.role);
        this.store.setLabEmail(response.data.labEmail);
        this.store.setLabName(response.data.labName);
        this.store.setTimeZone(response.data.timeZone);
        this.store.setEmailOpening(response.data.emailOpening);
        this.store.setEmailClosing(response.data.emailClosing);
        this.store.setTYEmailClosing(response.data.TYEmail);
        this.store.setLocation(response.data.location);
        this.store.setTransportationInstructions(
          response.data.transportationInstructions
        );
        this.store.setZoomLink(response.data.ZoomLink);

        const resolvedBranding = await brandingService.loadPublicBranding(
          response.data.lab
        );
        brandingService.applyBrandingToDocument(resolvedBranding);

        try {
          const profile = await externalAPIs.googleGetEmailAddress();
          const hasLabEmail = !!profile?.data?.labEmail;
          const hasAdminEmail = !!profile?.data?.adminEmail;
          const hasAdminToken = !!profile?.data?.adminEmailConfigured;
          this.store.setLabEmailStatus(hasLabEmail);
          // Do not treat a temporary Gmail profile lookup failure as lost OAuth
          // configuration; the persisted token is the configuration source.
          this.store.setAdminEmailStatus(hasAdminEmail || hasAdminToken);
        } catch (e) {
          this.store.setLabEmailStatus(false);
          this.store.setAdminEmailStatus(false);
        }

        this.changeTemporaryPassword = false;
        await this.$refs.confirmD.open("Welcome!", "Your password is set! Welcome!", {
          color: "success",
          noconfirm: true,
        });
        this.close();
        this.$router.push(this.afterLoginRoute());
      } catch (error) {
        this.error = error.response ? error.response.data.error : error.message;
      } finally {
        this.store.setLoadingStatus(false);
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
  },
  computed: {
    isGifLogo() {
      try {
        const { pathname } = new URL(this.branding.logoUrl, window.location.origin);
        return /\.gif$/i.test(pathname);
      } catch {
        return false;
      }
    },
    passwordConfirmationRule() {
      return this.newPassword === this.newPasswordVerify || "Password must match";
    },
  },
  watch: {
    dialog(val) {
      val || this.close();
    },
  },
};
</script>

<style scoped>
.break-banner {
  display: flex;
  align-items: center;
  justify-content: space-evenly;
  background: #d8f5fc;
  border-radius: 16px;
  padding: 12px 4%;
}
.break-banner h3 {
  color: #163660;
  font: italic 800 clamp(2rem, 4vw, 3.5rem) / 1.1 "Fira Sans", sans-serif;
  letter-spacing: -0.045em;
  transform: rotate(-3deg);
}
.break-banner svg {
  width: 29%;
  max-width: 190px;
}

.login-logo-frame {
  border-radius: 24px;
  box-shadow: 0 0 0 1px rgba(var(--v-border-color), 0.12), 0 6px 18px rgb(15 23 42 / 10%);
}

.border-bottom {
  border-bottom: 1px solid rgba(var(--v-border-color), 0.12);
}
.release-notes-container {
  max-height: 300px;
  overflow-y: auto;
  font-family: var(--ds-font-family-body), sans-serif;
  padding-right: 16px;
}
.release-notes-container :deep(h3) {
  color: var(--color-primary);
  margin-bottom: 8px;
  margin-top: 16px;
  font-family: var(--ds-font-family-heading);
}
.release-notes-container :deep(h3):first-child {
  margin-top: 0;
}
.release-notes-container :deep(ul) {
  padding-left: 20px;
  margin-bottom: 16px;
  font-size: 14px;
  color: #475569;
}
.release-notes-container :deep(li) {
  margin-bottom: 4px;
}
</style>
