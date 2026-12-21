<template>
  <v-container fluid>
    <v-alert
      v-if="emailSetupError"
      type="error"
      variant="flat"
      color="#c73460"
      class="mb-4"
      density="compact"
      style="font-weight: 600"
    >
      <v-icon start icon="mdi-alert-circle"></v-icon>
      {{ emailSetupError }}
    </v-alert>

    <div v-if="!store.labEmailStatus && !emailSetupError" class="mb-4">
      <v-alert
        border="start"
        type="error"
        color="#c73460"
        density="compact"
        style="font-weight: 600"
      >
        Lab email is not set up properly. Please set it up in the Settings page.
      </v-alert>
    </div>
    <div v-if="!store.adminEmailStatus" class="mb-4">
      <v-alert
        border="start"
        type="warning"
        color="#c7792c"
        density="compact"
        style="font-weight: 600"
      >
        Admin email is not set up properly. Please set it up in the Settings page.
      </v-alert>
    </div>
    <div v-if="store.trainingMode" class="mb-4">
      <v-alert
        border="start"
        type="warning"
        color="#c7792c"
        density="compact"
        style="font-weight: 600"
      >
        You are in training. Everything here is practice data.
      </v-alert>
    </div>

    <ConfirmDlg ref="confirmD" />

    <v-dialog v-model="migrationImportDialog" max-width="560px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title class="ds-header-gradient">Import complete system migration</v-card-title>
        <v-card-text class="pt-5">
          <v-alert type="warning" variant="tonal" density="compact" class="mb-4">
            This permanently replaces this system's database, uploaded files, and Google tokens. A local pre-import backup is created first.
          </v-alert>
          <v-file-input
            accept=".drdb-migration,application/octet-stream"
            label="Migration archive"
            variant="outlined"
            density="compact"
            prepend-icon=""
            @update:model-value="selectMigrationFile"
          />
          <v-text-field v-model="migrationImportPassphrase" type="password" label="Archive passphrase" variant="outlined" density="compact" />
          <v-text-field v-model="migrationConfirmation" label="Type REPLACE THIS SYSTEM to continue" variant="outlined" density="compact" />
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-spacer />
          <v-btn variant="text" :disabled="migrationLoading" @click="closeMigrationImport">Cancel</v-btn>
          <v-btn color="error" variant="flat" :loading="migrationLoading" :disabled="!canImportMigration" @click="importSystemMigration">Replace system</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-row>
      <v-col cols="12" md="4">
        <v-card class="ds-card mb-6" variant="flat">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-account-circle-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              User Account
            </span>
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text class="d-flex flex-column align-center py-8">
            <v-icon size="56" color="primary" class="mb-4" style="opacity: 0.15"
              >mdi-shield-lock-outline</v-icon
            >
            <v-btn
              color="primary"
              variant="outlined"
              prepend-icon="mdi-lock-reset"
              @click.stop="dialog = true"
            >
              Change Password
            </v-btn>
          </v-card-text>
        </v-card>

        <v-card class="ds-card mb-6" variant="flat">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-email-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Lab Email Account
            </span>
            <v-spacer></v-spacer>
            <v-chip
              v-if="store.labEmailStatus"
              size="x-small"
              variant="tonal"
              color="success"
            >
              <v-icon start size="12">mdi-check-circle</v-icon>Connected
            </v-chip>
            <v-chip v-else size="x-small" variant="tonal" color="error"
              >Not set up</v-chip
            >
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <p class="text-body-2 mb-3 text-muted">
              Follow this
              <a
                href="https://mcmasteru365-my.sharepoint.com/:p:/g/personal/xiaon8_mcmaster_ca/ERk1uev-LENDrca6aWXwSqYBAn1J1OEsJ3tNjPkbpvcwtA?e=Gz73ZK"
                target="_blank"
                class="font-weight-bold"
                >instruction</a
              >
              to link your lab's Google Workspace.
            </p>
            <v-text-field
              hide-details
              label="Associated lab email"
              :model-value="labEmail"
              readonly
              placeholder="No email is set up"
              variant="outlined"
              density="compact"
              prepend-inner-icon="mdi-email-outline"
              class="mb-4"
              bg-color="textbackground"
            ></v-text-field>
            <div class="d-flex flex-wrap" style="gap: 8px">
              <v-btn
                color="primary"
                variant="tonal"
                size="small"
                @click.stop="googleCredentialsURL('lab')"
                :disabled="!canManageLab"
                prepend-icon="mdi-google"
                >Setup Google Account</v-btn
              >
              <v-btn
                color="primary"
                variant="tonal"
                size="small"
                @click.stop="editLabInfo"
                :disabled="!canManageLab"
                prepend-icon="mdi-pencil-outline"
                >Update Lab Profile</v-btn
              >
            </div>
          </v-card-text>
        </v-card>

        <TrainingProgress v-if="canManageTraining" />
        <TrainingAccount v-if="canManageTraining" />

        <v-card class="ds-card mb-6" variant="flat">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-shield-account-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Admin Email
            </span>
            <v-spacer></v-spacer>
            <v-chip
              v-if="store.adminEmailStatus"
              size="x-small"
              variant="tonal"
              color="success"
            >
              <v-icon start size="12">mdi-check-circle</v-icon>Connected
            </v-chip>
            <v-chip v-else size="x-small" variant="tonal" color="error"
              >Not set up</v-chip
            >
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <v-text-field
              hide-details
              label="Administration email"
              :model-value="adminEmail"
              readonly
              placeholder="No email is set up"
              variant="outlined"
              density="compact"
              prepend-inner-icon="mdi-email-outline"
              class="mb-4"
              bg-color="textbackground"
            ></v-text-field>
            <div class="d-flex flex-wrap" style="gap: 8px">
              <v-tooltip location="top">
                <template v-slot:activator="{ props }">
                  <v-btn
                    v-bind="props"
                    color="primary"
                    variant="tonal"
                    size="small"
                    @click.stop="googleCredentialsURL('admin')"
                    :disabled="store.role != 'Admin'"
                    prepend-icon="mdi-google"
                    >Setup Admin</v-btn
                  >
                </template>
                <span>Only the Administrator can change the administration email.</span>
              </v-tooltip>
              <v-tooltip location="top">
                <template v-slot:activator="{ props }">
                  <v-btn
                    v-bind="props"
                    color="primary"
                    variant="tonal"
                    size="small"
                    @click.stop="createNewLab"
                    :disabled="store.role != 'Admin' || !store.adminEmailStatus"
                    prepend-icon="mdi-plus-circle-outline"
                    >Create Lab</v-btn
                  >
                </template>
                <span>Only the Administrator can create a new lab.</span>
              </v-tooltip>
            </div>
          </v-card-text>
        </v-card>

        <v-card v-if="canManageLab" class="ds-card mb-6" variant="flat">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-cog-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              System Settings
            </span>
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <template v-if="store.role === 'Admin'">
              <div
                class="text-caption font-weight-bold text-uppercase text-muted mb-2 px-1"
              >
                General Timezone
              </div>
              <v-select
                v-model="generalTimezone"
                :items="timezoneOptions"
                label="Select General Timezone"
                variant="outlined"
                density="compact"
                hide-details
                prepend-inner-icon="mdi-clock-outline"
                class="mb-3"
              ></v-select>
              <div class="d-flex justify-end">
                <v-btn
                  color="primary"
                  variant="tonal"
                  size="small"
                  @click="saveGeneralTimezone"
                  :loading="generalSettingLoading"
                  prepend-icon="mdi-content-save"
                  >Save General TZ</v-btn
                >
              </div>

              <v-divider class="my-4"></v-divider>

              <div
                class="text-caption font-weight-bold text-uppercase text-muted mb-2 px-1"
              >
                Global Branding
              </div>
              <v-text-field
                v-model="brandingConfig.appTitle"
                label="Website Title (Tab Text)"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-format-title"
                hint="Shown on the browser tab."
                persistent-hint
                @update:model-value="previewBrandingTitle"
                class="mb-3"
              ></v-text-field>
              <v-text-field
                v-model="brandingConfig.loginHeading"
                label="Login Heading"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-format-header-1"
                class="mb-3"
              ></v-text-field>
              <v-text-field
                v-model="brandingConfig.loginSubheading"
                label="Login Subheading"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-format-text"
                class="mb-3"
              ></v-text-field>
              <v-switch
                v-model="showAdvancedBrandingUrls"
                label="Show advanced image URL fields"
                color="primary"
                hide-details
                density="compact"
                class="mb-2"
              ></v-switch>
              <v-expand-transition>
                <v-text-field
                  v-if="showAdvancedBrandingUrls"
                  v-model="brandingConfig.logoUrl"
                  label="Global Logo URL"
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-image-outline"
                  class="mb-2"
                ></v-text-field>
              </v-expand-transition>
              <v-file-input
                accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/x-icon"
                label="Upload Global Logo"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-upload"
                prepend-icon=""
                class="mb-3"
                :loading="brandingUploadLoading.globalLogo"
                @update:model-value="uploadGlobalBrandingAsset('logo', $event)"
              ></v-file-input>
              <v-expand-transition>
                <v-text-field
                  v-if="showAdvancedBrandingUrls"
                  v-model="brandingConfig.faviconUrl"
                  label="Global Favicon URL"
                  variant="outlined"
                  density="compact"
                  prepend-inner-icon="mdi-tab"
                  class="mb-2"
                ></v-text-field>
              </v-expand-transition>
              <v-file-input
                accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon"
                label="Upload Global Favicon"
                variant="outlined"
                density="compact"
                prepend-inner-icon="mdi-upload"
                prepend-icon=""
                class="mb-3"
                :loading="brandingUploadLoading.globalFavicon"
                @update:model-value="uploadGlobalBrandingAsset('favicon', $event)"
              ></v-file-input>
              <div class="d-flex justify-end">
                <v-btn
                  color="primary"
                  variant="tonal"
                  size="small"
                  @click="saveBrandingSettings"
                  :loading="brandingSettingLoading"
                  prepend-icon="mdi-content-save"
                  >Save Global Branding</v-btn
                >
              </div>
            </template>
          </v-card-text>
        </v-card>

        <AiSettings v-if="store.role === 'Admin'" />

        <v-card v-if="store.role === 'Admin'" class="ds-card mb-6" variant="flat">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="error">mdi-database-sync-outline</v-icon>
            <span class="text-subtitle-1 font-weight-bold" style="font-family: var(--ds-font-family-heading); color: rgb(var(--v-theme-primary));">System Migration</span>
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <p class="text-body-2 text-muted mb-4">Create an encrypted full-system archive for a new DRDB deployment, or replace this deployment from a prior archive. Archives include participant data and Google credentials.</p>
            <v-text-field v-model="migrationExportPassphrase" type="password" label="New archive passphrase" hint="At least 12 characters. It is not stored by DRDB." persistent-hint variant="outlined" density="compact" class="mb-3" />
            <div class="d-flex flex-wrap" style="gap: 8px">
              <v-btn color="primary" variant="tonal" prepend-icon="mdi-download" :loading="migrationExportLoading" :disabled="migrationExportPassphrase.length < 12" @click="exportSystemMigration">Export migration</v-btn>
              <v-btn color="error" variant="tonal" prepend-icon="mdi-upload" :disabled="migrationExportLoading" @click="migrationImportDialog = true">Import migration</v-btn>
            </div>
          </v-card-text>
        </v-card>
      </v-col>

      <v-col cols="12" md="8">
        <v-card class="ds-card mb-6" variant="flat">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-upload-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Batch Upload Participants
            </span>
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <p class="text-body-2 mb-3 text-muted">
              Use this
              <a
                href="https://mcmasteru365-my.sharepoint.com/:x:/g/personal/xiaon8_mcmaster_ca/EeFyaQJH4H9Imh_JzXojHeIBMCzy0mAj9DaezEQK0Ri5iQ?e=8jJIrM"
                target="_blank"
                class="font-weight-bold"
                >spreadsheet</a
              >
              as a template to upload multiple participants at once. Ensure DoB is
              formatted as <b>DD/MM/YYYY</b>.
            </p>
            <v-file-input
              ref="fileSelect"
              accept=".xlsx, .csv"
              label="Select import file"
              @update:model-value="selectFile"
              v-model="inputFile"
              variant="outlined"
              density="compact"
              prepend-inner-icon="mdi-file-excel-outline"
              prepend-icon=""
              :disabled="!['Admin', 'PI', 'Lab manager'].includes(store.role)"
            >
            </v-file-input>
            <div class="d-flex justify-end mt-2">
              <v-btn
                color="#F59E0B"
                class="text-white font-weight-bold"
                variant="flat"
                @click.stop="batchImport()"
                :disabled="!inputFile"
                :loading="loadingStatus"
                prepend-icon="mdi-cloud-upload"
                >Upload Data</v-btn
              >
            </div>
          </v-card-text>
        </v-card>

        <v-card class="ds-card mb-6" variant="flat" v-show="store.labEmailStatus">
          <v-toolbar
            color="transparent"
            density="compact"
            class="px-2 cursor-pointer"
            @click="testingRoomsOpen = !testingRoomsOpen"
          >
            <v-icon class="mr-2" color="primary">mdi-door-open</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Testing Rooms
            </span>
            <v-chip
              v-if="currentTestingRooms.length > 0"
              size="x-small"
              variant="tonal"
              color="primary"
              class="ml-2"
            >
              {{ currentTestingRooms.length }}
            </v-chip>
            <v-spacer></v-spacer>
            <v-btn
              :icon="testingRoomsOpen ? 'mdi-chevron-up' : 'mdi-chevron-down'"
              variant="text"
              size="small"
            ></v-btn>
          </v-toolbar>
          <v-expand-transition>
            <div v-show="testingRoomsOpen">
              <v-divider></v-divider>
              <v-card-text>
                <TestingRooms
                  :testingRooms="currentTestingRooms"
                  :labId="store.lab"
                  @testingRoomsUpdated="testingRoomsUpdated"
                />
              </v-card-text>
            </div>
          </v-expand-transition>
        </v-card>

        <LabEmailAppearance v-if="canViewScheduledJobs && store.lab" :key="store.lab" :lab-id="store.lab" :lab-name="store.labName" @saved="emailAppearanceVersion++" />
        <LabReminderTests v-if="canViewScheduledJobs && store.lab" :key="'reminder-tests-' + store.lab" :lab-id="store.lab" :branding-version="emailAppearanceVersion" />

        <v-card v-if="canViewScheduledJobs" class="ds-card mb-6" variant="flat">
          <v-card-title>Family re-engagement</v-card-title>
          <v-card-text>
            <v-switch
              :model-value="reengagementApprovalRequired"
              label="Require approval before re-engaging families"
              hint="When enabled, an Admin, PI, or Lab manager must approve each child and study before recruitment."
              persistent-hint
              color="primary"
              :disabled="reengagementPolicyBusy"
              @update:model-value="saveReengagementPolicy"
            ></v-switch>
          </v-card-text>
        </v-card>

        <v-card class="ds-card mb-6" variant="flat" v-if="canViewScheduledJobs">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-cog-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Lab Preferences
            </span>
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <!-- Auto-Complete Passed Schedules -->
            <div class="d-flex align-center mb-1">
              <v-switch
                v-model="labSettingsConfig.autoCompletion"
                label="Auto-Complete Passed Schedules"
                color="primary"
                hide-details
                density="compact"
                class="flex-grow-1"
                @change="saveLabSettings"
              ></v-switch>
            </div>
            <div class="d-flex align-start mb-2 pl-2" style="gap: 8px">
              <span
                class="text-body-2 text-medium-emphasis mt-2"
                style="white-space: nowrap"
                >Mark as completed after</span
              >
              <div style="max-width: 100px">
                <v-text-field
                  v-model.number="labSettingsConfig.autoCompletionDays"
                  type="number"
                  min="1"
                  max="14"
                  density="compact"
                  variant="outlined"
                  hint="1 – 14 days"
                  persistent-hint
                  :rules="[(v) => (v >= 1 && v <= 14) || '1–14']"
                  :disabled="!labSettingsConfig.autoCompletion"
                  @change="saveLabSettings"
                ></v-text-field>
              </div>
              <span class="text-body-2 text-medium-emphasis mt-2">days</span>
            </div>

            <v-text-field
              v-for="field in autoClosurePreferences"
              :key="field.key"
              v-model.number="labSettingsConfig[field.key]"
              :label="field.label"
              type="number"
              min="0"
              max="365"
              step="1"
              density="compact"
              variant="outlined"
              hint="0 turns this rule off"
              persistent-hint
              :disabled="field.requiresAutoCompletion !== labSettingsConfig.autoCompletion"
              :rules="[validAutoClosureDays]"
              @change="saveLabSettings"
            ></v-text-field>

            <!-- Allow Editing Completed Schedules -->
            <v-switch
              v-model="labSettingsConfig.allowUpdateCompleted"
              label="Allow Editing Completed Schedules"
              color="primary"
              hide-details
              density="compact"
              @change="saveLabSettings"
            ></v-switch>
          </v-card-text>
        </v-card>

        <v-card class="ds-card mb-6" variant="flat" v-if="canViewScheduledJobs">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="warning">mdi-alert-circle-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Stale Appointment Backlog
            </span>
            <v-spacer></v-spacer>
            <v-btn
              variant="text"
              size="small"
              color="primary"
              prepend-icon="mdi-refresh"
              :loading="staleBacklogLoading"
              @click="loadStaleBacklog"
            >
              Refresh
            </v-btn>
          </v-toolbar>
          <v-card-text>
            <p class="text-caption text-medium-emphasis mb-3">
              Open appointments with no update in the last
              {{ staleBacklog ? staleBacklog.maxAgeDays : 13 }} days — anything
              auto-completion may not have closed yet. Read-only.
            </p>
            <v-alert
              v-if="staleBacklogError"
              type="error"
              variant="tonal"
              density="compact"
              class="mb-3"
              >{{ staleBacklogError }}</v-alert
            >
            <div v-if="staleBacklogLoading" class="py-3">
              <v-progress-linear indeterminate />
            </div>
            <template v-else-if="staleBacklog">
              <v-row dense>
                <v-col cols="6" sm="3">
                  <v-card variant="tonal" class="pa-3 text-center">
                    <div class="text-h6">{{ staleBacklog.totalOpen }}</div>
                    <div class="text-caption">open past threshold</div>
                  </v-card>
                </v-col>
                <v-col cols="6" sm="3">
                  <v-card variant="tonal" class="pa-3 text-center">
                    <div class="text-h6">{{ staleBacklog.deferred }}</div>
                    <div class="text-caption">deferred</div>
                  </v-card>
                </v-col>
                <v-col cols="12" sm="6">
                  <v-card variant="tonal" class="pa-3 text-center">
                    <div class="text-h6">
                      {{ staleBacklog.optedOutLabs.length }}
                    </div>
                    <div class="text-caption">opted-out labs</div>
                  </v-card>
                </v-col>
              </v-row>
              <v-table density="compact" class="mt-3">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th class="text-right">Open</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(count, status) in staleBacklog.byStatus"
                    :key="status"
                  >
                    <td>{{ status }}</td>
                    <td class="text-right">{{ count }}</td>
                  </tr>
                  <tr v-if="!staleBacklog.totalOpen">
                    <td colspan="2" class="text-medium-emphasis">
                      None older than the threshold.
                    </td>
                  </tr>
                </tbody>
              </v-table>
              <div
                v-if="staleBacklog.optedOutLabs.length"
                class="text-caption mt-2"
              >
                Opted-out labs (not auto-closed): {{
                  staleBacklog.optedOutLabs.join(", ")
                }}
              </div>
            </template>
          </v-card-text>
        </v-card>

        <v-card class="ds-card mb-6" variant="flat" v-if="canViewScheduledJobs">
          <v-toolbar color="transparent" density="compact" class="px-2">
            <v-icon class="mr-2" color="primary">mdi-calendar-clock-outline</v-icon>
            <span
              class="text-subtitle-1 font-weight-bold"
              style="
                font-family: var(--ds-font-family-heading);
                color: rgb(var(--v-theme-primary));
              "
            >
              Scheduled Backend Tasks
            </span>
            <v-spacer></v-spacer>
            <v-btn
              variant="text"
              size="small"
              color="primary"
              prepend-icon="mdi-refresh"
              :loading="scheduledJobsLoading"
              :disabled="holidayModeSaving"
              @click="loadScheduledJobs"
              >Refresh</v-btn
            >
          </v-toolbar>
          <v-divider></v-divider>
          <v-card-text>
            <p class="text-body-2 mb-3 text-muted">
              Automated backend jobs configured on the server. Configurable tasks can be
              adjusted per lab; system tasks run globally and cannot be modified.
            </p>
            <v-alert
              v-if="scheduledJobsError"
              density="compact"
              type="error"
              variant="tonal"
              class="mb-4"
            >
              {{ scheduledJobsError }}
            </v-alert>

            <div v-if="scheduledJobsLoading" class="py-3">
              <v-progress-linear indeterminate color="primary"></v-progress-linear>
            </div>

            <template v-else>
              <div class="pa-4 mb-4 rounded border">
                <div class="d-flex align-center flex-wrap ga-3">
                  <span class="text-body-2 font-weight-bold">Holiday mode</span>
                  <v-chip v-if="holidayMode" color="warning" size="small">Daily reminders paused</v-chip>
                  <v-spacer />
                  <v-switch :model-value="holidayMode === true" color="primary" hide-details
                    label="Pause daily researcher emails" :loading="holidayModeSaving"
                    :disabled="holidayMode === null || holidayModeSaving"
                    @update:model-value="saveHolidayMode" />
                </div>
                <p class="text-caption text-medium-emphasis">
                  Pauses experimenter reminders, completion and rejection prompts, and deferred follow-ups
                  for this lab until you turn it off. Enabled tasks then resume at their next scheduled time.
                  Family emails and weekly reports continue as configured.
                </p>
                <v-alert v-if="holidayModeError" type="error" variant="tonal" density="compact" class="mt-3">
                  {{ holidayModeError }}
                </v-alert>
              </div>
              <div class="pa-4 mb-4 rounded border">
                <div class="d-flex align-center flex-wrap ga-3">
                  <span class="text-body-2 font-weight-bold">Personal openings</span>
                  <v-chip v-if="emailOpenings !== null" :color="emailOpenings ? 'success' : 'warning'" size="small" variant="tonal">{{ emailOpenings ? "On" : "Off" }}</v-chip>
                  <v-spacer />
                  <v-switch :model-value="emailOpenings === true" color="primary" hide-details
                    label="Add a short personal opening to reminders" :loading="emailOpeningsSaving"
                    :disabled="emailOpenings === null || emailOpeningsSaving"
                    @update:model-value="saveEmailOpenings" />
                </div>
                <p class="text-caption text-medium-emphasis">
                  Adds a warm line after the greeting in parent reminders and researcher reminders: a welcome for
                  first visits, a birthday wish, seasonal wishes through the year, and encouragement for new
                  student researchers. See examples under Reminder Email Tests.
                </p>
                <v-alert v-if="emailOpeningsError" type="error" variant="tonal" density="compact" class="mt-3">
                  {{ emailOpeningsError }}
                </v-alert>
              </div>
              <div class="pa-4 mb-4 rounded border">
                <div class="d-flex align-center flex-wrap" style="gap: 12px">
                  <div class="text-body-2 font-weight-bold">Weekly lab activity report</div>
                  <v-chip size="x-small" :color="activityReportEnabled ? 'success' : 'warning'" variant="tonal">{{ activityReportEnabled ? 'On' : 'Off' }}</v-chip>
                  <v-spacer></v-spacer>
                  <v-switch v-model="activityReportEnabled" :disabled="!activityReportReady || activityReportSaving" hide-details label="Enable weekly report" @update:model-value="saveActivityReportToggle"></v-switch>
                </div>
                <p class="text-caption text-medium-emphasis mb-3">
                  Runs Mondays at 5:00 a.m. in the lab's configured timezone.
                </p>
                <div class="d-flex align-start flex-wrap" style="gap: 12px">
                  <v-text-field v-model="activityReportRecipient" type="email" label="Report recipient"
                    :disabled="!activityReportReady"
                    placeholder="Lab email" hint="Leave blank to use the lab email."
                    persistent-hint density="compact" variant="outlined" style="min-width: 240px"></v-text-field>
                  <v-btn color="primary" variant="tonal" :loading="activityReportSaving"
                    :disabled="!activityReportReady"
                    height="40" @click="saveActivityReportSettings">Save settings</v-btn>
                </div>
                <v-alert v-if="activityReportError" type="error" variant="tonal" density="compact" class="mt-3">{{ activityReportError }}</v-alert>
              </div>
              <v-expansion-panels
                v-model="jobsPanels"
                multiple
                variant="accordion"
                class="rounded"
              >
                <!-- ── Panel 1: Configurable tasks ── -->
                <v-expansion-panel>
                  <v-expansion-panel-title>
                    <div class="d-flex align-center" style="gap: 8px">
                      <v-icon color="primary" size="small">mdi-tune</v-icon>
                      <span class="text-body-2 font-weight-bold">Configurable Tasks</span>
                      <v-chip size="x-small" color="primary" variant="tonal">{{
                        editableJobs.length
                      }}</v-chip>
                    </div>
                  </v-expansion-panel-title>
                  <v-expansion-panel-text class="pa-0">
                    <v-table density="compact">
                      <thead>
                        <tr>
                          <th class="text-left">Task</th>
                          <th class="text-left">Description</th>
                          <th class="text-left" style="min-width: 250px">Run Time</th>
                          <th class="text-left">Status</th>
                          <th class="text-left">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="job in editableJobs" :key="job.id">
                          <td class="text-body-2">{{ job.name }}</td>
                          <td class="text-body-2">
                            {{ job.description || "No description." }}
                          </td>
                          <td>
                            <div
                              class="d-flex align-center"
                              style="gap: 8px; padding: 4px 0"
                            >
                              <div class="text-caption text-medium-emphasis">
                                Every Day at
                              </div>
                              <v-text-field
                                v-model="jobDrafts[job.id].time"
                                type="time"
                                density="compact"
                                variant="outlined"
                                hide-details
                                style="max-width: 130px"
                              ></v-text-field>
                              <v-btn
                                size="small"
                                color="primary"
                                variant="tonal"
                                :loading="Boolean(jobActionLoading[job.id])"
                                @click="saveJobRuntime(job)"
                                >Save</v-btn
                              >
                            </div>
                            <!-- <div class="text-caption text-medium-emphasis">
                              {{ job.schedule }}
                            </div> -->
                          </td>
                          <td>
                            <v-chip
                              :color="job.enabled && !(holidayMode && job.researcherReminder) ? 'success' : 'warning'"
                              size="x-small"
                              variant="tonal"
                            >
                              {{ !job.enabled ? "Shut down" : holidayMode && job.researcherReminder ? "Paused" : "Active" }}
                            </v-chip>
                          </td>
                          <td>
                            <v-btn
                              v-if="job.enabled"
                              size="small"
                              color="warning"
                              variant="tonal"
                              prepend-icon="mdi-power"
                              :loading="Boolean(jobActionLoading[job.id])"
                              @click="setJobEnabled(job, false)"
                              >Shutdown</v-btn
                            >
                            <v-btn
                              v-else
                              size="small"
                              color="success"
                              variant="tonal"
                              prepend-icon="mdi-play"
                              :loading="Boolean(jobActionLoading[job.id])"
                              @click="setJobEnabled(job, true)"
                              >Resume</v-btn
                            >
                          </td>
                        </tr>
                        <tr v-if="!editableJobs.length">
                          <td colspan="5" class="text-medium-emphasis py-3">
                            No configurable tasks found.
                          </td>
                        </tr>
                      </tbody>
                    </v-table>
                  </v-expansion-panel-text>
                </v-expansion-panel>

                <!-- ── Panel 2: System tasks ── -->
                <v-expansion-panel>
                  <v-expansion-panel-title>
                    <div class="d-flex align-center" style="gap: 8px">
                      <v-icon color="secondary" size="small">mdi-cog-outline</v-icon>
                      <span class="text-body-2 font-weight-bold">System Tasks</span>
                      <v-chip size="x-small" color="secondary" variant="tonal">{{
                        readonlyJobs.length
                      }}</v-chip>
                    </div>
                  </v-expansion-panel-title>
                  <v-expansion-panel-text class="pa-0">
                    <v-table density="compact">
                      <thead>
                        <tr>
                          <th class="text-left">Task</th>
                          <th class="text-left">Description</th>
                          <th class="text-left">Schedule</th>
                          <th class="text-left">Status</th>
                          <th class="text-left">Timezone</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="job in readonlyJobs" :key="job.id">
                          <td class="text-body-2">{{ job.name }}</td>
                          <td class="text-body-2">
                            {{ job.description || "No description." }}
                          </td>
                          <td>
                            <div class="text-body-2">{{ job.schedule }}</div>
                            <!-- <div class="text-caption text-medium-emphasis">Cron: {{ job.cron }}</div> -->
                          </td>
                          <td>
                            <v-chip
                              :color="job.enabled ? 'success' : 'warning'"
                              size="x-small"
                              variant="tonal"
                            >
                              {{ job.enabled ? "Active" : "Shut down" }}
                            </v-chip>
                          </td>
                          <td class="text-body-2">{{ job.timezone }}</td>
                        </tr>
                        <tr v-if="!readonlyJobs.length">
                          <td colspan="5" class="text-medium-emphasis py-3">
                            No system tasks found.
                          </td>
                        </tr>
                      </tbody>
                    </v-table>
                  </v-expansion-panel-text>
                </v-expansion-panel>
              </v-expansion-panels>
            </template>
          </v-card-text>
        </v-card>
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

    <v-dialog v-model="dialogImport" max-width="800px" persistent>
      <v-card class="ds-card" variant="flat">
        <v-card-title
          class="d-flex justify-space-between align-center py-4 ds-header-gradient"
        >
          <span
            class="text-h6 font-weight-bold"
            style="font-family: var(--ds-font-family-heading)"
            >Import Results</span
          >
        </v-card-title>
        <v-card-text class="pt-6">
          <div
            align="start"
            v-html="importReport"
            class="text-body-1"
            style="line-height: 1.6"
          ></div>
        </v-card-text>
        <v-card-actions class="px-6 pb-6">
          <v-spacer></v-spacer>
          <v-btn color="primary" variant="flat" @click="dialogImport = false"
            >Acknowledge</v-btn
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

    <v-dialog v-model="dialogNewLab" max-width="800px" persistent scrollable>
      <v-card class="ds-card" variant="flat">
        <v-card-title
          class="d-flex justify-space-between align-center py-4 ds-header-gradient"
        >
          <span
            class="text-h6 font-weight-bold"
            style="font-family: var(--ds-font-family-heading)"
            >Create New Lab</span
          >
          <v-btn
            icon="mdi-close"
            variant="text"
            density="comfortable"
            @click="closeNewLab"
          ></v-btn>
        </v-card-title>
        <v-divider></v-divider>
        <v-card-text class="pt-6 pb-2" style="max-height: 70vh">
          <v-form ref="formNewLab" v-model="valid" lazy-validation>
            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1"
            >
              Lab Identity
            </div>
            <v-row dense class="mb-4">
              <v-col cols="12" md="6">
                <v-text-field
                  label="Lab Name *"
                  v-model="currentLab.LabName"
                  variant="outlined"
                  density="compact"
                  :rules="[(v) => !!v || 'Lab Name is required']"
                ></v-text-field>
              </v-col>
              <v-col cols="12" md="6">
                <v-text-field
                  label="Default Zoom Link"
                  v-model="currentLab.ZoomLink"
                  variant="outlined"
                  density="compact"
                ></v-text-field>
              </v-col>
            </v-row>

            <v-divider class="mb-4"></v-divider>
            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1"
            >
              PI / Lab Manager Profile
            </div>
            <v-row dense>
              <v-col cols="12" md="6" v-for="item in labPI" :key="item.label">
                <v-select
                  v-if="item.options"
                  :items="roleOptions"
                  v-model="currentLab.Personnels[0][item.field]"
                  :label="item.label"
                  variant="outlined"
                  density="compact"
                ></v-select>
                <v-text-field
                  v-else
                  :label="item.label"
                  v-model="currentLab.Personnels[0][item.field]"
                  variant="outlined"
                  density="compact"
                ></v-text-field>
              </v-col>
            </v-row>
          </v-form>
        </v-card-text>
        <v-card-actions class="px-6 pb-6 pt-0">
          <v-spacer></v-spacer>
          <v-btn color="grey-darken-1" variant="text" @click="closeNewLab">Cancel</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            @click="saveNewLab"
            prepend-icon="mdi-content-save"
            >Create Lab</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="dialogEditLab" max-width="1200px" persistent scrollable>
      <v-card class="ds-card" variant="flat">
        <v-card-title
          class="d-flex justify-space-between align-center py-4 ds-header-gradient"
        >
          <span
            class="text-h6 font-weight-bold"
            style="font-family: var(--ds-font-family-heading)"
            >Update Lab Profile</span
          >
          <v-btn
            icon="mdi-close"
            variant="text"
            density="comfortable"
            @click="closeEditLab"
            :disabled="requestInProgress"
          ></v-btn>
        </v-card-title>

        <v-divider></v-divider>

        <v-card-text
          class="pt-6 pb-2"
          style="max-height: 70vh; background-color: var(--ds-field-bg)"
        >
          <v-form ref="formEdit" v-model="valid" lazy-validation>
            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1"
            >
              Global Information
            </div>
            <v-row>
              <v-col cols="12" md="4">
                <v-text-field
                  label="Lab Name *"
                  v-model="editedLab.LabName"
                  variant="outlined"
                  density="compact"
                  bg-color="white"
                  :rules="[(v) => !!v || 'Lab Name is required']"
                ></v-text-field>
              </v-col>
              <v-col cols="12" md="8">
                <v-text-field
                  label="Physical Location"
                  v-model="editedLab.Location"
                  variant="outlined"
                  density="compact"
                  bg-color="white"
                ></v-text-field>
              </v-col>
              <v-col cols="12">
                <v-text-field
                  label="Default Zoom Link (Online Studies)"
                  v-model="editedLab.ZoomLink"
                  variant="outlined"
                  density="compact"
                  bg-color="white"
                ></v-text-field>
              </v-col>
              <v-col cols="12" md="4">
                <v-select
                  label="Lab Timezone"
                  v-model="editedLab.Timezone"
                  :items="timezoneOptions"
                  variant="outlined"
                  density="compact"
                  bg-color="white"
                  clearable
                  placeholder="Inherit General TZ"
                ></v-select>
              </v-col>
            </v-row>

            <v-divider class="my-6"></v-divider>
            <div
              class="text-caption font-weight-bold text-uppercase text-muted mb-3 px-1"
            >
              Email Templates
            </div>

            <v-row>
              <v-col cols="12" md="6" v-for="item in labEmailTemplate" :key="item.label">
                <v-card
                  variant="outlined"
                  class="bg-white pa-4 h-100"
                  style="border-color: var(--ds-field-border)"
                >
                  <h3
                    class="text-subtitle-1 font-weight-bold text-primary mb-2"
                    style="font-family: var(--ds-font-family-heading)"
                  >
                    {{ item.label }}
                  </h3>
                  <v-textarea
                    :placeholder="item.placeholder"
                    variant="outlined"
                    no-resize
                    rows="5"
                    v-model="editedLab[item.field]"
                    hide-details
                    density="compact"
                  ></v-textarea>
                </v-card>
              </v-col>
            </v-row>
          </v-form>
        </v-card-text>

        <v-card-actions
          class="px-6 pb-6 pt-0"
          style="background-color: var(--ds-field-bg)"
        >
          <v-spacer></v-spacer>
          <v-btn
            color="grey-darken-1"
            variant="text"
            @click="closeEditLab"
            :disabled="requestInProgress"
            >Cancel</v-btn
          >
          <v-btn
            color="primary"
            variant="flat"
            @click="saveEditLab"
            :loading="requestInProgress"
            prepend-icon="mdi-content-save"
            >Save Changes</v-btn
          >
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script>
import AiSettings from "@/components/AiSettings.vue";
import TrainingProgress from "@/components/TrainingProgress.vue";
import TrainingAccount from "@/components/TrainingAccount.vue";
import login from "@/services/login";
import lab from "@/services/lab";
import family from "@/services/family";
import externalAPIs from "@/services/externalAPIs";
import jobsService from "@/services/jobs";
import systemSetting from "@/services/systemSetting";
import LabReminderTests from "@/components/LabReminderTests.vue";
import LabEmailAppearance from "@/components/LabEmailAppearance.vue";
import brandingService, { DEFAULT_BRANDING } from "@/services/branding";
import systemMigration from "@/services/systemMigration";
import TestingRooms from "@/components/testingRooms.vue";
import ConfirmDlg from "@/components/ConfirmDialog.vue";
import moment from "moment";
import { useMainStore } from "@/stores/mainStore";

export default {
  components: {
    AiSettings,
    TrainingProgress, TrainingAccount, LabEmailAppearance, LabReminderTests, TestingRooms, ConfirmDlg },
  setup() {
    const store = useMainStore();
    return { store };
  },
  data() {
    return {
      testingRoomsOpen: true,
      password: null,
      newPassword: null,
      newPasswordVerify: null,
      dialog: false,
      valid: true,
      dialogGoogle: false,
      dialogImport: false,
      setAdmin: false,
      signInCode: null,
      labEmail: "Lab email is not set up yet.",
      adminEmail: "Admin email is not set up yet.",
      emailSetupError: null,
      dialogNewLab: false,
      dialogEditLab: false,
      currentLab: {
        LabName: "",
        PI: "",
        ZoomLink: "",
        Personnels: [{ Name: "", Initial: "", Role: "", Email: "", Calendar: "" }],
      },
      editedLab: {
        LabName: null,
        Email: null,
        Location: null,
        ZoomLink: null,
        EmailOpening: null,
        EmailClosing: null,
        TYEmail: null,
        TransportationInstructions: null,
      },
      reengagementApprovalRequired: false,
      reengagementPolicyBusy: true,
      labSettingsConfig: {
        autoCompletion: true,
        allowUpdateCompleted: false,
        autoCompletionDays: 2,
        staleScheduleDays: 13,
        deferralGraceDays: 0,
        outreachStaleDays: 0,
        staleCeilingDays: 0,
      },
      autoClosurePreferences: [
        { key: "deferralGraceDays", label: "Reject deferred invitations after days past availability", requiresAutoCompletion: true },
        { key: "outreachStaleDays", label: "Reject outreach invitations after days of inactivity", requiresAutoCompletion: true },
        { key: "staleCeilingDays", label: "Reject stale invitations after days of inactivity when auto-completion is off", requiresAutoCompletion: false },
      ],
      inputFile: undefined,
      uploadFile: null,
      importReport: "",
      loadingStatus: false,
      roleOptions: ["PI", "Lab manager"],
      requestInProgress: false,
      currentTestingRooms: [],
      holidayMode: null,
      holidayModeSaving: false,
      holidayModeError: "",
      emailOpenings: null,
      emailOpeningsSaving: false,
      emailOpeningsError: "",
      scheduledJobs: [],
      scheduledJobsLoading: false,
      scheduledJobsError: null,
      staleBacklog: null,
      staleBacklogLoading: false,
      staleBacklogError: null,
      activityReportRecipient: '',
      activityReportEnabled: false,
      activityReportSavedEnabled: false,
      activityReportReady: false,
      activityReportSaving: false,
      activityReportError: null,
      jobDrafts: {},
      jobActionLoading: {},
      jobsPanels: [0],
      generalTimezone: null,
      generalSettingLoading: false,
      brandingConfig: { ...DEFAULT_BRANDING },
      brandingSettingLoading: false,
      emailAppearanceVersion: 0,
      brandingUploadLoading: {
        globalLogo: false,
        globalFavicon: false,
      },
      showAdvancedBrandingUrls: false,
      migrationExportPassphrase: "",
      migrationExportLoading: false,
      migrationImportDialog: false,
      migrationFile: null,
      migrationImportPassphrase: "",
      migrationConfirmation: "",
      migrationLoading: false,
      timezoneOptions: [
        "Africa/Abidjan",
        "Africa/Accra",
        "Africa/Addis_Ababa",
        "Africa/Algiers",
        "Africa/Asmara",
        "Africa/Bamako",
        "Africa/Bangui",
        "Africa/Banjul",
        "Africa/Bissau",
        "Africa/Blantyre",
        "Africa/Brazzaville",
        "Africa/Bujumbura",
        "Africa/Cairo",
        "Africa/Casablanca",
        "Africa/Ceuta",
        "Africa/Conakry",
        "Africa/Dakar",
        "Africa/Dar_es_Salaam",
        "Africa/Djibouti",
        "Africa/Douala",
        "Africa/El_Aaiun",
        "Africa/Freetown",
        "Africa/Gaborone",
        "Africa/Harare",
        "Africa/Johannesburg",
        "Africa/Juba",
        "Africa/Kampala",
        "Africa/Khartoum",
        "Africa/Kigali",
        "Africa/Kinshasa",
        "Africa/Lagos",
        "Africa/Libreville",
        "Africa/Lome",
        "Africa/Luanda",
        "Africa/Lubumbashi",
        "Africa/Lusaka",
        "Africa/Malabo",
        "Africa/Maputo",
        "Africa/Maseru",
        "Africa/Mbabane",
        "Africa/Mogadishu",
        "Africa/Monrovia",
        "Africa/Nairobi",
        "Africa/Ndjamena",
        "Africa/Niamey",
        "Africa/Nouakchott",
        "Africa/Ouagadougou",
        "Africa/Porto-Novo",
        "Africa/Sao_Tome",
        "Africa/Tripoli",
        "Africa/Tunis",
        "Africa/Windhoek",
        "America/Adak",
        "America/Anchorage",
        "America/Anguilla",
        "America/Antigua",
        "America/Araguaina",
        "America/Argentina/Buenos_Aires",
        "America/Argentina/Catamarca",
        "America/Argentina/Cordoba",
        "America/Argentina/Jujuy",
        "America/Argentina/La_Rioja",
        "America/Argentina/Mendoza",
        "America/Argentina/Rio_Gallegos",
        "America/Argentina/Salta",
        "America/Argentina/San_Juan",
        "America/Argentina/San_Luis",
        "America/Argentina/Tucuman",
        "America/Argentina/Ushuaia",
        "America/Aruba",
        "America/Asuncion",
        "America/Atikokan",
        "America/Bahia",
        "America/Bahia_Banderas",
        "America/Barbados",
        "America/Belem",
        "America/Belize",
        "America/Blanc-Sablon",
        "America/Boa_Vista",
        "America/Bogota",
        "America/Boise",
        "America/Cambridge_Bay",
        "America/Campo_Grande",
        "America/Cancun",
        "America/Caracas",
        "America/Cayenne",
        "America/Cayman",
        "America/Chicago",
        "America/Chihuahua",
        "America/Ciudad_Juarez",
        "America/Costa_Rica",
        "America/Creston",
        "America/Cuiaba",
        "America/Curacao",
        "America/Danmarkshavn",
        "America/Dawson",
        "America/Dawson_Creek",
        "America/Denver",
        "America/Detroit",
        "America/Dominica",
        "America/Edmonton",
        "America/Eirunepe",
        "America/El_Salvador",
        "America/Fort_Nelson",
        "America/Fortaleza",
        "America/Glace_Bay",
        "America/Goose_Bay",
        "America/Grand_Turk",
        "America/Grenada",
        "America/Guadeloupe",
        "America/Guatemala",
        "America/Guayaquil",
        "America/Guyana",
        "America/Halifax",
        "America/Havana",
        "America/Hermosillo",
        "America/Indiana/Indianapolis",
        "America/Indiana/Knox",
        "America/Indiana/Marengo",
        "America/Indiana/Petersburg",
        "America/Indiana/Tell_City",
        "America/Indiana/Vevay",
        "America/Indiana/Vincennes",
        "America/Indiana/Winamac",
        "America/Inuvik",
        "America/Iqaluit",
        "America/Jamaica",
        "America/Juneau",
        "America/Kentucky/Louisville",
        "America/Kentucky/Monticello",
        "America/Kralendijk",
        "America/La_Paz",
        "America/Lima",
        "America/Los_Angeles",
        "America/Lower_Princes",
        "America/Maceio",
        "America/Managua",
        "America/Manaus",
        "America/Marigot",
        "America/Martinique",
        "America/Matamoros",
        "America/Mazatlan",
        "America/Menominee",
        "America/Merida",
        "America/Metlakatla",
        "America/Mexico_City",
        "America/Miquelon",
        "America/Moncton",
        "America/Monterrey",
        "America/Montevideo",
        "America/Montserrat",
        "America/Nassau",
        "America/New_York",
        "America/Nome",
        "America/Noronha",
        "America/North_Dakota/Beulah",
        "America/North_Dakota/Center",
        "America/North_Dakota/New_Salem",
        "America/Ojinaga",
        "America/Panama",
        "America/Paramaribo",
        "America/Phoenix",
        "America/Port-au-Prince",
        "America/Port_of_Spain",
        "America/Porto_Velho",
        "America/Puerto_Rico",
        "America/Punta_Arenas",
        "America/Rankin_Inlet",
        "America/Recife",
        "America/Regina",
        "America/Resolute",
        "America/Rio_Branco",
        "America/Santarem",
        "America/Santiago",
        "America/Santo_Domingo",
        "America/Sao_Paulo",
        "America/Scoresbysund",
        "America/Sitka",
        "America/St_Barthelemy",
        "America/St_Johns",
        "America/St_Kitts",
        "America/St_Lucia",
        "America/St_Thomas",
        "America/St_Vincent",
        "America/Swift_Current",
        "America/Tegucigalpa",
        "America/Thule",
        "America/Tijuana",
        "America/Toronto",
        "America/Tortola",
        "America/Vancouver",
        "America/Whitehorse",
        "America/Winnipeg",
        "America/Yakutat",
        "Antarctica/Casey",
        "Antarctica/Davis",
        "Antarctica/DumontDUrville",
        "Antarctica/Macquarie",
        "Antarctica/Mawson",
        "Antarctica/McMurdo",
        "Antarctica/Palmer",
        "Antarctica/Rothera",
        "Antarctica/Syowa",
        "Antarctica/Troll",
        "Antarctica/Vostok",
        "Arctic/Longyearbyen",
        "Asia/Aden",
        "Asia/Almaty",
        "Asia/Amman",
        "Asia/Anadyr",
        "Asia/Aqtau",
        "Asia/Aqtobe",
        "Asia/Ashgabat",
        "Asia/Atyrau",
        "Asia/Baghdad",
        "Asia/Bahrain",
        "Asia/Baku",
        "Asia/Bangkok",
        "Asia/Barnaul",
        "Asia/Beirut",
        "Asia/Bishkek",
        "Asia/Brunei",
        "Asia/Chita",
        "Asia/Colombo",
        "Asia/Damascus",
        "Asia/Dhaka",
        "Asia/Dili",
        "Asia/Dubai",
        "Asia/Dushanbe",
        "Asia/Famagusta",
        "Asia/Gaza",
        "Asia/Hebron",
        "Asia/Ho_Chi_Minh",
        "Asia/Hong_Kong",
        "Asia/Hovd",
        "Asia/Irkutsk",
        "Asia/Jakarta",
        "Asia/Jayapura",
        "Asia/Jerusalem",
        "Asia/Kabul",
        "Asia/Kamchatka",
        "Asia/Karachi",
        "Asia/Kathmandu",
        "Asia/Khandyga",
        "Asia/Kolkata",
        "Asia/Krasnoyarsk",
        "Asia/Kuala_Lumpur",
        "Asia/Kuching",
        "Asia/Kuwait",
        "Asia/Macau",
        "Asia/Magadan",
        "Asia/Makassar",
        "Asia/Manila",
        "Asia/Muscat",
        "Asia/Nicosia",
        "Asia/Novokuznetsk",
        "Asia/Novosibirsk",
        "Asia/Omsk",
        "Asia/Oral",
        "Asia/Phnom_Penh",
        "Asia/Pontianak",
        "Asia/Pyongyang",
        "Asia/Qatar",
        "Asia/Qostanay",
        "Asia/Qyzylorda",
        "Asia/Riyadh",
        "Asia/Sakhalin",
        "Asia/Samarkand",
        "Asia/Seoul",
        "Asia/Shanghai",
        "Asia/Singapore",
        "Asia/Srednekolymsk",
        "Asia/Taipei",
        "Asia/Tashkent",
        "Asia/Tbilisi",
        "Asia/Tehran",
        "Asia/Thimphu",
        "Asia/Tokyo",
        "Asia/Tomsk",
        "Asia/Ulaanbaatar",
        "Asia/Urumqi",
        "Asia/Ust-Nera",
        "Asia/Vientiane",
        "Asia/Vladivostok",
        "Asia/Yakutsk",
        "Asia/Yangon",
        "Asia/Yekaterinburg",
        "Asia/Yerevan",
        "Atlantic/Azores",
        "Atlantic/Bermuda",
        "Atlantic/Canary",
        "Atlantic/Cape_Verde",
        "Atlantic/Faroe",
        "Atlantic/Madeira",
        "Atlantic/Reykjavik",
        "Atlantic/South_Georgia",
        "Atlantic/Stanley",
        "Atlantic/St_Helena",
        "Australia/Adelaide",
        "Australia/Brisbane",
        "Australia/Broken_Hill",
        "Australia/Darwin",
        "Australia/Eucla",
        "Australia/Hobart",
        "Australia/Lindeman",
        "Australia/Lord_Howe",
        "Australia/Melbourne",
        "Australia/Perth",
        "Australia/Sydney",
        "Europe/Amsterdam",
        "Europe/Andorra",
        "Europe/Astrakhan",
        "Europe/Athens",
        "Europe/Belgrade",
        "Europe/Berlin",
        "Europe/Bratislava",
        "Europe/Brussels",
        "Europe/Bucharest",
        "Europe/Budapest",
        "Europe/Busingen",
        "Europe/Chisinau",
        "Europe/Copenhagen",
        "Europe/Dublin",
        "Europe/Gibraltar",
        "Europe/Guernsey",
        "Europe/Helsinki",
        "Europe/Isle_of_Man",
        "Europe/Istanbul",
        "Europe/Jersey",
        "Europe/Kaliningrad",
        "Europe/Kirov",
        "Europe/Kyiv",
        "Europe/Lisbon",
        "Europe/Ljubljana",
        "Europe/London",
        "Europe/Luxembourg",
        "Europe/Madrid",
        "Europe/Malta",
        "Europe/Mariehamn",
        "Europe/Minsk",
        "Europe/Monaco",
        "Europe/Moscow",
        "Europe/Oslo",
        "Europe/Paris",
        "Europe/Podgorica",
        "Europe/Prague",
        "Europe/Riga",
        "Europe/Rome",
        "Europe/Samara",
        "Europe/San_Marino",
        "Europe/Sarajevo",
        "Europe/Saratov",
        "Europe/Simferopol",
        "Europe/Skopje",
        "Europe/Sofia",
        "Europe/Stockholm",
        "Europe/Tallinn",
        "Europe/Tirane",
        "Europe/Ulyanovsk",
        "Europe/Vaduz",
        "Europe/Vatican",
        "Europe/Vienna",
        "Europe/Vilnius",
        "Europe/Volgograd",
        "Europe/Warsaw",
        "Europe/Zagreb",
        "Europe/Zurich",
        "Indian/Antananarivo",
        "Indian/Chagos",
        "Indian/Christmas",
        "Indian/Cocos",
        "Indian/Comoro",
        "Indian/Kerguelen",
        "Indian/Mahe",
        "Indian/Maldives",
        "Indian/Mauritius",
        "Indian/Mayotte",
        "Indian/Reunion",
        "Pacific/Apia",
        "Pacific/Auckland",
        "Pacific/Bougainville",
        "Pacific/Chatham",
        "Pacific/Easter",
        "Pacific/Efate",
        "Pacific/Fakaofo",
        "Pacific/Fiji",
        "Pacific/Funafuti",
        "Pacific/Galapagos",
        "Pacific/Gambier",
        "Pacific/Guadalcanal",
        "Pacific/Guam",
        "Pacific/Honolulu",
        "Pacific/Kanton",
        "Pacific/Kiritimati",
        "Pacific/Kosrae",
        "Pacific/Kwajalein",
        "Pacific/Majuro",
        "Pacific/Marquesas",
        "Pacific/Nauru",
        "Pacific/Niue",
        "Pacific/Norfolk",
        "Pacific/Noumea",
        "Pacific/Pago_Pago",
        "Pacific/Palau",
        "Pacific/Pitcairn",
        "Pacific/Port_Moresby",
        "Pacific/Rarotonga",
        "Pacific/Saipan",
        "Pacific/Tahiti",
        "Pacific/Tarawa",
        "Pacific/Tongatapu",
        "Pacific/Wake",
        "Pacific/Wallis",
        "UTC",
      ],
      labPI: [
        { label: "Name of PI/Manager", field: "Name" },
        { label: "Initials", field: "Initial" },
        { label: "Email of PI/Manager", field: "Email" },
        { label: "Phone", field: "Phone" },
        { label: "Role", field: "Role", options: "role" },
        { label: "Calendar of PI/Manager", field: "Calendar" },
      ],
      labEmailTemplate: [
        {
          label: "Email Opening",
          field: "EmailOpening",
          placeholder: "The opening sentence to parents",
        },
        {
          label: "Email Closing",
          field: "EmailClosing",
          placeholder:
            "The closing sentence to parents. It usually mentions how the parents can reach the lab.",
        },
        {
          label: "Thank You Email",
          field: "TYEmail",
          placeholder: "A paragraph shown at the bottom of thank you emails.",
        },
        {
          label: "Transportation Instructions",
          field: "TransportationInstructions",
          placeholder: "Instructions for how to come to the lab.",
        },
      ],
    };
  },
  computed: {
    passwordConfirmationRule() {
      return this.newPassword === this.newPasswordVerify || "Password must match";
    },
    newPasswordRule() {
      return (
        this.newPassword !== this.password ||
        "New password must be different from the current one."
      );
    },
    canManageLab() {
      return ["Admin", "PI", "PostDoc", "GradStudent", "Lab manager"].includes(
        this.store.role
      );
    },
    canManageTraining() {
      return ["Admin", "PI", "Lab manager"].includes(this.store.role);
    },
    canViewScheduledJobs() {
      return ["Admin", "PI", "Lab manager"].includes(this.store.role);
    },
    editableJobs() {
      return this.scheduledJobs.filter((j) => j.editable);
    },
    readonlyJobs() {
      return this.scheduledJobs.filter((j) => !j.editable);
    },
    canImportMigration() {
      return this.migrationFile && this.migrationImportPassphrase.length >= 12 && this.migrationConfirmation === "REPLACE THIS SYSTEM";
    },
  },
  methods: {
    async exportSystemMigration() {
      if (this.store.role !== "Admin" || this.migrationExportPassphrase.length < 12) return;
      this.migrationExportLoading = true;
      try {
        const response = await systemMigration.exportMigration(this.migrationExportPassphrase);
        const url = URL.createObjectURL(new Blob([response.data]));
        const link = document.createElement("a");
        link.href = url;
        link.download = `drdb-migration-${new Date().toISOString().slice(0, 10)}.drdb-migration`;
        link.click();
        URL.revokeObjectURL(url);
        this.migrationExportPassphrase = "";
      } catch (error) {
        this.$refs.confirmD.open("Export failed", error?.response?.data?.message || "Could not create the migration archive.", { color: "error", noconfirm: true });
      }
      this.migrationExportLoading = false;
    },
    selectMigrationFile(value) {
      this.migrationFile = Array.isArray(value) ? value[0] : value;
    },
    closeMigrationImport() {
      this.migrationImportDialog = false;
      this.migrationFile = null;
      this.migrationImportPassphrase = "";
      this.migrationConfirmation = "";
    },
    async importSystemMigration() {
      if (this.store.role !== "Admin" || !this.canImportMigration) return;
      this.migrationLoading = true;
      try {
        await systemMigration.importMigration(this.migrationFile, this.migrationImportPassphrase);
        this.closeMigrationImport();
        this.$refs.confirmD.open("Migration complete", "The system was replaced successfully. Please sign in again using an account from the imported system.", { color: "success", noconfirm: true });
      } catch (error) {
        this.$refs.confirmD.open("Import failed", error?.response?.data?.message || "The archive could not be imported. This system was not changed unless the restore had already begun.", { color: "error", noconfirm: true });
      }
      this.migrationLoading = false;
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
    createNewLab() {
      this.dialogNewLab = true;
    },
    async editLabInfo() {
      this.editedLab.LabName = this.store.labName;
      // Only copy the email if it looks like a real email to avoid saving placeholder text
      this.editedLab.Email =
        this.labEmail && this.labEmail.includes("@") ? this.labEmail : null;
      this.editedLab.EmailOpening = this.store.emailOpening;
      this.editedLab.EmailClosing = this.store.emailClosing;
      this.editedLab.TYEmail = this.store.tyEmailClosing;
      this.editedLab.TransportationInstructions = this.store.transportationInstructions;
      this.editedLab.Location = this.store.location;
      this.editedLab.ZoomLink = this.store.ZoomLink;
      this.editedLab.Timezone = this.store.timeZone;
      this.dialogEditLab = true;
    },
    async saveNewLab() {
      const { valid } = await this.$refs.formNewLab.validate();
      if (!valid) {
        this.$refs.confirmD.open(
          "Validation Error",
          "Please fill in all required fields.",
          { color: "warning", noconfirm: true }
        );
        return;
      }
      try {
        this.currentLab.PI = this.currentLab.Personnels[0].Initial;
        await lab.create(this.currentLab);
        this.$refs.confirmD.open(
          "Lab Created",
          "A new lab is created!<br>PI's account is created!<br>A sample study is created!",
          { color: "success", noconfirm: true }
        );
      } catch (error) {
        console.log(error);
      }
      this.closeNewLab();
    },
    async saveEditLab() {
      const { valid } = await this.$refs.formEdit.validate();
      if (!valid) {
        this.$refs.confirmD.open(
          "Validation Error",
          "Please fill in all required fields.",
          { color: "warning", noconfirm: true }
        );
        return;
      }
      this.requestInProgress = true;
      try {
        await lab.update(this.editedLab);
        this.store.setLabName(this.editedLab.LabName);
        this.store.setEmailOpening(this.editedLab.EmailOpening);
        this.store.setEmailClosing(this.editedLab.EmailClosing);
        this.store.setTYEmailClosing(this.editedLab.TYEmail);
        this.store.setLocation(this.editedLab.Location);
        this.store.setTransportationInstructions(
          this.editedLab.TransportationInstructions
        );
        this.store.setZoomLink(this.editedLab.ZoomLink);
        this.store.setTimeZone(this.editedLab.Timezone);
        this.$refs.confirmD.open("Updated", "Lab information is updated!", {
          color: "success",
          noconfirm: true,
        });
      } catch (error) {
        console.log(error);
      }
      this.requestInProgress = false;
      this.closeEditLab();
    },
    closeNewLab() {
      this.dialogNewLab = false;
      setTimeout(() => {
        this.currentLab = {
          LabName: "",
          PI: "",
          ZoomLink: "",
          Personnels: [{ Name: "", Initial: "", Role: "", Email: "", Calendar: "" }],
        };
      }, 300);
    },
    closeEditLab() {
      this.dialogEditLab = false;
      setTimeout(() => {
        this.editedLab = {
          LabName: null,
          Location: null,
          ZoomLink: null,
          EmailOpening: null,
          EmailClosing: null,
          TYEmail: null,
          TransportationInstructions: null,
        };
      }, 300);
    },
    async googleCredentialsURL(accountType) {
      this.setAdmin = accountType === "admin";
      this.dialogGoogle = true;
      try {
        const credentialsURL = await externalAPIs.googleCredentialsURL();
        window.open(credentialsURL.data, "_blank");
      } catch (error) {
        console.log(error);
      }
    },
    async setLabToken() {
      try {
        const response = await externalAPIs.setLabToken(this.signInCode);
        this.labEmail = response.data.Email;
        this.editedLab.Email = response.data.Email; // Update the form state with the new email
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
    selectFile(file) {
      if (file) {
        var reader = new FileReader();
        reader.onload = async (e) => {
          try {
            const XLSX = (await import("xlsx")).default || (await import("xlsx"));
            var data = new Uint8Array(e.target.result);
            var workbook = XLSX.read(data, { type: "array" });
            let sheetName = workbook.SheetNames[0];
            let worksheet = workbook.Sheets[sheetName];
            var newParticipants = XLSX.utils.sheet_to_json(worksheet);
            newParticipants.forEach((participant) => {
              participant.DoB = moment(participant.DoB, "DD/MM/YYYY").toDate();
              if (!participant.Name)
                participant.Name = participant.Child_Last_Name
                  ? participant.Child_First_Name + " " + participant.Child_Last_Name
                  : participant.Child_First_Name;
              participant.Name = (participant.Name || "")
                .replace(/undefined /g, "")
                .replace(/ undefined/g, "");
              if (participant.Phone)
                participant.Phone = participant.Phone.replace(/-/g, "");
              if (participant.CellPhone)
                participant.CellPhone = participant.CellPhone.replace(/-/g, "");
              participant.Age = moment().diff(participant.DoB, "days");
              participant.DoB = moment(participant.DoB).format("YYYY-MM-DD");
            });
            this.uploadFile = newParticipants;
          } catch (err) {
            this.$refs.confirmD.open(
              "Error",
              "Error parsing the file. Please ensure it is a valid .xlsx or .csv file.",
              { color: "error", noconfirm: true }
            );
          }
        };
        reader.readAsArrayBuffer(file);
      }
    },
    async batchImport() {
      if (this.uploadFile) {
        this.loadingStatus = true;
        try {
          const importResults = await family.batchImport(this.uploadFile);
          this.importReport = this.importOutput(importResults.data);
          this.dialogImport = true;
        } catch (error) {
          this.$refs.confirmD.open(
            "Error",
            "Batch import failed. Please check the file format.",
            { color: "error", noconfirm: true }
          );
        }
        this.uploadFile = null;
      }
      this.loadingStatus = false;
    },
    importOutput(importResults) {
      var alertText =
        "<strong>Please copy the following information for your record.</strong><br><strong>" +
        importResults.nOfAdded +
        "</strong> families were imported.<br>";
      if (importResults.doubleCheckList && importResults.doubleCheckList.length > 0) {
        alertText +=
          "<br><strong>Check if these families have duplicated child records. They probably just have twins.</strong><br>";
        importResults.doubleCheckList.forEach((fam) => {
          alertText +=
            " - <strong>Family ID</strong>: " +
            fam.FK_Family +
            ", <strong>Email</strong>: " +
            fam.Email +
            "<br>";
        });
      }
      if (importResults.nOfSkip > 0) {
        alertText +=
          "<br><strong>There are " +
          importResults.nOfSkip +
          " children not being imported because they are already in the database:</strong><br>";
        importResults.skipList.forEach((child) => {
          alertText +=
            " - <strong>Child name</strong>: " +
            child.Name +
            ", <strong>DoB</strong>: " +
            child.DoB +
            ", <strong>Family email</strong>: " +
            child.Email +
            "<br>";
        });
      }
      return alertText;
    },
    testingRoomsUpdated(testingRooms) {
      this.currentTestingRooms = testingRooms;
    },
    async loadStaleBacklog() {
      if (!this.canViewScheduledJobs) {
        this.staleBacklog = null;
        return;
      }
      this.staleBacklogLoading = true;
      this.staleBacklogError = null;
      try {
        const response = await jobsService.getStaleBacklog();
        this.staleBacklog = response.data;
      } catch (error) {
        this.staleBacklog = null;
        this.staleBacklogError = "Failed to load the stale appointment backlog.";
      } finally {
        this.staleBacklogLoading = false;
      }
    },
    async saveHolidayMode(enabled) {
      if (this.holidayModeSaving || this.holidayMode === null) return;
      this.holidayModeSaving = true;
      this.holidayModeError = "";
      try {
        const { data } = await jobsService.updateHolidayMode(enabled);
        this.holidayMode = data.holidayMode;
      } catch {
        this.holidayMode = null;
        this.holidayModeError = "Could not confirm holiday mode. Refresh to check its status.";
      } finally {
        this.holidayModeSaving = false;
      }
    },
    async saveEmailOpenings(enabled) {
      if (this.emailOpeningsSaving || this.emailOpenings === null) return;
      this.emailOpeningsSaving = true;
      this.emailOpeningsError = "";
      try {
        const { data } = await jobsService.updateEmailOpenings(enabled);
        this.emailOpenings = data.emailOpenings;
      } catch {
        this.emailOpenings = null;
        this.emailOpeningsError = "Could not confirm the setting. Refresh to check its status.";
      } finally {
        this.emailOpeningsSaving = false;
      }
    },
    async loadScheduledJobs() {
      if (!this.canViewScheduledJobs) {
        this.scheduledJobs = [];
        this.scheduledJobsError = null;
        return;
      }

      this.scheduledJobsLoading = true;
      this.holidayMode = null;
      this.holidayModeError = "";
      this.emailOpenings = null;
      this.emailOpeningsError = "";
      this.scheduledJobsError = null;

      try {
        const response = await jobsService.getScheduledJobs();
        this.scheduledJobs = response.data.jobs || [];
        if (typeof response.data.emailOpenings === "boolean") {
          this.emailOpenings = response.data.emailOpenings;
        } else {
          this.emailOpeningsError = "The openings setting is unavailable. Refresh to try again.";
        }
        if (typeof response.data.holidayMode === "boolean") {
          this.holidayMode = response.data.holidayMode;
        } else {
          this.holidayModeError = "Holiday mode is unavailable. Refresh to try again.";
        }
        this.scheduledJobs.forEach((job) => {
          const existing = this.jobDrafts[job.id] || {};
          this.jobDrafts[job.id] = {
            time: existing.time || this.dailyCronToTime(job.cron),
          };
        });
      } catch (error) {
        this.scheduledJobs = [];
        this.scheduledJobsError = "Failed to load scheduled backend tasks.";
      }

      this.scheduledJobsLoading = false;
      try {
        this.activityReportReady = false;
        const response = await jobsService.getActivityReportSettings();
        this.activityReportRecipient = response.data.recipient || '';
        this.activityReportEnabled = response.data.enabled === true;
        this.activityReportSavedEnabled = this.activityReportEnabled;
        this.activityReportError = null;
        this.activityReportReady = true;
      } catch (error) {
        this.activityReportError = 'Failed to load weekly report settings.';
      }
    },
    async saveActivityReportSettings() {
      this.activityReportSaving = true;
      this.activityReportError = null;
      try {
        const response = await jobsService.updateActivityReportSettings({ recipient: this.activityReportRecipient, enabled: this.activityReportEnabled });
        this.activityReportRecipient = response.data.recipient;
        this.activityReportEnabled = response.data.enabled;
        this.activityReportSavedEnabled = response.data.enabled;
        this.$refs.confirmD.open('Saved', 'Report settings saved.', { color: 'success', noconfirm: true });
      } catch (error) {
        this.activityReportError = error?.response?.data?.message || 'Failed to save report settings.';
      } finally {
        this.activityReportSaving = false;
      }
    },
    async saveActivityReportToggle(enabled) {
      this.activityReportSaving = true;
      this.activityReportError = null;
      try {
        const response = await jobsService.updateActivityReportSettings({ recipient: this.activityReportRecipient, enabled });
        this.activityReportEnabled = response.data.enabled;
        this.activityReportSavedEnabled = response.data.enabled;
        this.activityReportRecipient = response.data.recipient;
      } catch (error) {
        this.activityReportEnabled = this.activityReportSavedEnabled;
        this.activityReportError = error?.response?.data?.message || 'Failed to update weekly report status.';
      } finally {
        this.activityReportSaving = false;
      }
    },
    dailyCronToTime(cronExpression) {
      const parts = (cronExpression || "").split(" ");
      if (parts.length !== 5) return "";

      const minute = Number(parts[0]);
      const hour = Number(parts[1]);
      if (Number.isNaN(minute) || Number.isNaN(hour)) return "";

      return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    },
    timeToCron(timeValue) {
      const raw = (timeValue || "").trim();
      if (!raw) return null;

      // Supports both "HH:mm" and locale strings like "hh:mm AM/PM".
      const match = raw.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
      if (!match) return null;

      let hour = Number(match[1]);
      const minute = Number(match[2]);
      const meridiem = match[3] ? match[3].toUpperCase() : null;

      if (Number.isNaN(hour) || Number.isNaN(minute) || minute < 0 || minute > 59) {
        return null;
      }

      if (meridiem) {
        if (hour < 1 || hour > 12) return null;
        if (meridiem === "AM") {
          hour = hour === 12 ? 0 : hour;
        } else {
          hour = hour === 12 ? 12 : hour + 12;
        }
      } else if (hour < 0 || hour > 23) {
        return null;
      }

      return `${minute} ${hour} * * *`;
    },
    async saveJobRuntime(job) {
      const selectedTime = this.jobDrafts[job.id]?.time;
      const nextCron = this.timeToCron(selectedTime);
      if (!nextCron) {
        this.$refs.confirmD.open(
          "Invalid Time",
          "Please choose a valid time before saving.",
          { color: "warning", noconfirm: true }
        );
        return;
      }

      this.jobActionLoading[job.id] = true;
      try {
        await jobsService.updateScheduledJob(job.id, { cron: nextCron });
        this.$refs.confirmD.open("Updated", `${job.name} runtime has been updated.`, {
          color: "success",
          noconfirm: true,
        });
        await this.loadScheduledJobs();
      } catch (error) {
        const message =
          error?.response?.data?.message || "Could not update this task runtime.";
        this.$refs.confirmD.open("Error", message, {
          color: "error",
          noconfirm: true,
        });
      }
      this.jobActionLoading[job.id] = false;
    },
    async setJobEnabled(job, enabled) {
      this.jobActionLoading[job.id] = true;
      try {
        await jobsService.updateScheduledJob(job.id, { enabled });
        this.$refs.confirmD.open(
          "Updated",
          enabled ? `${job.name} has resumed.` : `${job.name} has been shut down.`,
          { color: "success", noconfirm: true }
        );
        await this.loadScheduledJobs();
      } catch (error) {
        const message =
          error?.response?.data?.message ||
          (enabled ? "Could not resume this task." : "Could not shut down this task.");
        this.$refs.confirmD.open("Error", message, { color: "error", noconfirm: true });
      }
      this.jobActionLoading[job.id] = false;
    },
    async saveGeneralTimezone() {
      this.generalSettingLoading = true;
      try {
        await systemSetting.updateSetting({
          SettingKey: "GeneralTimezone",
          SettingValue: this.generalTimezone,
        });
        this.$refs.confirmD.open(
          "Success",
          "General timezone has been updated application-wide.",
          { color: "success", noconfirm: true }
        );
        // Refresh local store if they are inheriting
        if (!this.store.timeZone) {
          // You might want to refresh the store's timeZone here if it's currently null
          // But for now, a refresh or simple message is enough.
        }
      } catch (error) {
        this.$refs.confirmD.open("Error", "Failed to update general timezone.", {
          color: "error",
          noconfirm: true,
        });
      }
      this.generalSettingLoading = false;
    },
    async loadGeneralTimezone() {
      if (this.store.role !== "Admin") return;
      try {
        const response = await systemSetting.getSettings("GeneralTimezone");
        if (response.data?.SettingValue) {
          this.generalTimezone = response.data.SettingValue;
        }
      } catch (error) {
        console.error("Failed to load general timezone:", error);
      }
    },
    async loadBrandingSettings() {
      this.brandingSettingLoading = true;
      try {
        if (this.store.role === "Admin") {
          this.brandingConfig = await brandingService.loadGlobalBrandingSettings();
        }
      } catch (error) {
        console.error("Failed to load branding settings:", error);
        this.brandingConfig = { ...DEFAULT_BRANDING };
      }
      this.brandingSettingLoading = false;
    },
    async saveBrandingSettings() {
      if (this.store.role !== "Admin") return;

      this.brandingSettingLoading = true;
      try {
        const entries = brandingService.toSystemSettingEntries(this.brandingConfig);
        for (const entry of entries) {
          await systemSetting.updateSetting(entry);
        }

        this.brandingConfig = brandingService.normalizeBranding(this.brandingConfig);
        brandingService.applyBrandingToDocument(this.brandingConfig);

        this.$refs.confirmD.open("Success", "Branding settings have been updated.", {
          color: "success",
          noconfirm: true,
        });
      } catch (error) {
        this.$refs.confirmD.open("Error", "Failed to update branding settings.", {
          color: "error",
          noconfirm: true,
        });
      }
      this.brandingSettingLoading = false;
    },
    previewBrandingTitle() {
      brandingService.applyBrandingToDocument(this.brandingConfig);
    },
    normalizeUploadFile(fileOrList) {
      if (!fileOrList) return null;
      if (Array.isArray(fileOrList)) return fileOrList[0] || null;
      return fileOrList;
    },
    async uploadGlobalBrandingAsset(assetType, fileOrList) {
      if (this.store.role !== "Admin") return;

      const file = this.normalizeUploadFile(fileOrList);
      if (!file) return;

      const loadingKey = assetType === "logo" ? "globalLogo" : "globalFavicon";
      this.brandingUploadLoading[loadingKey] = true;
      try {
        const assetUrl = await brandingService.uploadBrandingAsset({
          assetType,
          scope: "global",
          file,
        });

        if (assetType === "logo") {
          this.brandingConfig.logoUrl = assetUrl;
        } else {
          this.brandingConfig.faviconUrl = assetUrl;
          brandingService.applyBrandingToDocument(this.brandingConfig);
        }
      } catch (error) {
        const detail =
          error?.response?.data?.message || error?.message || "Unknown error";
        this.$refs.confirmD.open("Error", `Failed to upload branding image. ${detail}`, {
          color: "error",
          noconfirm: true,
        });
      }
      this.brandingUploadLoading[loadingKey] = false;
    },
    async loadReengagementPolicy() {
      try {
        const key = `LabReengagementApproval_${this.store.lab}`;
        const { data } = await systemSetting.getSettings(key);
        this.reengagementApprovalRequired = data?.SettingKey === key && data.SettingValue === "true";
        this.reengagementPolicyBusy = false;
      } catch (error) {
        this.$refs.confirmD.open("Settings unavailable", "Could not load the re-engagement setting.", {
          color: "error", noconfirm: true,
        });
      }
    },
    async saveReengagementPolicy(required) {
      this.reengagementPolicyBusy = true;
      try {
        await systemSetting.updateSetting({
          SettingKey: `LabReengagementApproval_${this.store.lab}`,
          SettingValue: String(required),
        });
        this.reengagementApprovalRequired = required;
      } catch (error) {
        this.$refs.confirmD.open("Settings unchanged", "Could not save the re-engagement setting.", {
          color: "error", noconfirm: true,
        });
      } finally {
        this.reengagementPolicyBusy = false;
      }
    },
    async loadLabSettings() {
      try {
        const labId = this.store.lab;
        if (!labId) return;
        const response = await systemSetting.getSettings(`LabSettings_${labId}`);
        if (response.data && response.data.SettingValue) {
          // Drop the retired auto-cancellation keys so the next save removes them.
          const { autoCancellation, autoCancellationDays, ...val } = JSON.parse(response.data.SettingValue);
          this.labSettingsConfig = { ...this.labSettingsConfig, ...val };
          this.store.setLabSettings(this.labSettingsConfig);
        } else {
          this.store.setLabSettings(this.labSettingsConfig);
        }
      } catch (err) {
        console.error("Failed to load lab settings:", err);
      }
    },
    validAutoClosureDays(value) {
      return (Number.isInteger(value) && value >= 0 && value <= 365) || "Enter a whole number from 0 to 365.";
    },
    async saveLabSettings() {
      try {
        const labId = this.store.lab;
        if (!labId) return;

        if (this.autoClosurePreferences.some(({ key }) =>
          this.validAutoClosureDays(this.labSettingsConfig[key]) !== true
        )) return;

        // Clamp all duration fields to the valid range (1–90 days)
        const clamp = (val, min, max, fallback) => {
          const n = parseInt(val, 10);
          if (isNaN(n) || n < min) return fallback;
          if (n > max) return max;
          return n;
        };
        this.labSettingsConfig.autoCompletionDays = clamp(
          this.labSettingsConfig.autoCompletionDays,
          1,
          14,
          2
        );
        this.labSettingsConfig.staleScheduleDays = clamp(
          this.labSettingsConfig.staleScheduleDays,
          1,
          14,
          13
        );

        await systemSetting.updateSetting({
          SettingKey: `LabSettings_${labId}`,
          SettingValue: JSON.stringify(this.labSettingsConfig),
        });

        this.store.setLabSettings(this.labSettingsConfig);
      } catch (err) {
        this.$refs.confirmD.open("Lab preferences unchanged", err?.response?.data?.message ||
          "Could not save the lab preferences.", { color: "error", noconfirm: true });
        console.error("Failed to save lab settings:", err);
      }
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
    dialogNewLab(val) {
      val || this.closeNewLab();
    },
    dialogEditLab(val) {
      val || this.closeEditLab();
    },
  },
  beforeUnmount() {
    window.removeEventListener("message", this.handleOAuthMessage);
  },
  async mounted() {
    window.addEventListener("message", this.handleOAuthMessage);
    this.currentTestingRooms = this.store.testingRooms || [];
    if (this.canViewScheduledJobs) {
      this.loadScheduledJobs();
      this.loadStaleBacklog();
      this.loadLabSettings();
      this.loadReengagementPolicy();
    }
    if (this.canManageLab) {
      await this.loadBrandingSettings();
    }
    if (this.store.role === "Admin") {
      await this.loadGeneralTimezone();
    }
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
