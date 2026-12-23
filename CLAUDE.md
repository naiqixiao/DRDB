# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

DRDB (Developmental Research Database) is a laboratory management system for developmental psychology and cognitive science research labs. It handles participant recruitment, longitudinal study tracking, scheduling, and personnel management.

## Tech Stack

- **Backend** (`server/`): Express.js, Sequelize ORM, MariaDB, Google APIs (Gmail + Calendar)
- **Frontend** (`client/`): Vue 3, Vite, Pinia (state management), Vuetify 3 (UI components)
- **Process Manager**: PM2 (production)
- **Web Server**: Nginx (reverse proxy, production)

## Commands

| Command | Directory | Description |
| --- | --- | --- |
| `npm start` | `server/` | Start backend with `node server.js` (port 3000, no auto-reload) |
| `npm test` | `server/` | Run Jest tests (`NODE_ENV=test`) |
| `npm run dev` | `client/` | Start Vite dev server (port 5173) |
| `npm run build` | `client/` | Build for production (outputs to `client/dist`) |
| `npm run preview` | `client/` | Preview production build locally |

No project-level linting or formatting configs exist. Prettier is a server devDependency but has no config file or script entry.

**Note:** Set the timezone with `TIMEZONE`. `config/general.js` uses it for the DB connection and overwrites `process.env.TZ` with it at startup; it is also the cron job fallback.

## Backend Architecture

**Entry point:** `server/server.js` loads `dotenv`, creates the HTTP server, registers cron jobs from `server/jobs/scheduler.js`, and handles graceful shutdown (SIGTERM/SIGINT: drain connections, force-close after 10s).

**App setup:** `server/app.js` configures Express middleware (CORS, body-parser, Morgan, Swagger) and mounts all route handlers under `/api/*`.

**Route -> Controller -> Model pattern:**
- Routes: `server/api/routes/*.js` — define REST endpoints
- Controllers: `server/api/controllers/*.js` — business logic
- Models: `server/api/models/DRDB.js` — defines all Sequelize associations; auto-generated model files in `server/api/models/SequelizeAuto/` (19 entities: Appointment, Child, Conversations, Experimenter, ExperimenterAssignment, Family, Feedback, Lab, Personnel, PersonnelHistory, ReengagementException, Schedule, ScheduledJobSetting, SecondExperimenterAssignment, Sibling, Study, StudyAgeGroup, SystemSetting, TestingRoom)
- Middleware: `server/api/middleware/check-auth.js` — JWT auth guard; `validate.js` — request validation; `oAuth.js` — loads Google OAuth2 credentials + token for a given lab, attaches `req.oAuth2Client`

**Auth:** JWT-based. Tokens sent as `Authorization: Bearer <token>`. The `check-auth` middleware verifies tokens and attaches `req.userData`.

**Google OAuth:** The `oAuth` middleware reads credentials from `api/google/general/credentials.json` and per-lab tokens from `api/google/labs/lab{labId}/token.json`. It supports both `"web"` and `"installed"` credential formats (use `"web"` in production).

**DB config:** `server/config/general.js` reads from `.env` via `dotenv`. Connection pool config (hardcoded): max 10, min 0, acquire 30s, idle 10s. `freezeTableName: true` and utf8mb4 charset on all models.

**Cron jobs:** Defined in `server/jobs/scheduler.js` as `SCHEDULED_JOBS` array (`EDITABLE_JOB_IDS` lists the editable ones):
- **Editable (lab-scoped):** `family-reminders`, `experimenter-reminders`, `auto-completion-prompt`, `auto-rejection-prompt`, `availability-resume-prompt` — can be enabled/disabled and rescheduled per-lab via `/api/jobs`. Settings persisted in `ScheduledJobSetting` model.
- **Lab-scoped, not editable:** `weekly-activity-report` (Mondays 05:00).
- **Pollers:** `family-email-replies` and `schedule-time-offers` (every 5 min), `training-maintenance` (every 10 min), `schedule-email-recovery` (every 15 min).
- **Global (nightly maintenance):** `update-child-ages`, `past-appt-completion`, `reset-rtu-counters`, `release-old-families`, `auto-retire-personnel`, `update-study-summaries` — cannot be edited.

Timezone resolution order: `Lab.Timezone` > `SystemSetting.GeneralTimezone` > `process.env.TIMEZONE` > `"America/Toronto"`.

**Google integration:** Gmail + Calendar credentials go in `server/api/google/general/credentials.json` (gitignored). OAuth flow uses `web` app type, not `installed`. Per-lab OAuth tokens are stored at `server/api/google/labs/lab{labId}/token.json`. See README.md for full setup guide.

**Swagger API docs:** Available at `/api-docs` when the server is running.

**API route registry** (mounted in `app.js`):
```
/api/user             — auth, login, user profile
/api/family            — family CRUD
/api/child             — child CRUD
/api/conversation      — recruitment conversations
/api/study             — study definitions
/api/personnel         — lab personnel
/api/lab               — lab configuration
/api/experimenter      — study-experimenter assignments
/api/appointment       — appointment scheduling
/api/experimentAssignment — experimenter assignments for appointments (1st + 2nd)
/api/schedule          — family study schedules
/api/reengagement      — re-engagement exceptions (recruit a child again for a study)
/api/cal               — Google Calendar integration
/api/gmail             — Gmail integration
/api/family-email-replies — tracked family email replies
/api/family-emails     — family email history
/api/training          — training (practice) workspaces
/api/schedule-offers   — offered appointment times (Google Forms)
/api/extAPIs           — external API proxies
/api/feedback          — feedback submissions
/api/reminder          — email reminders
/api/RTU               — real-time update counters
/api/jobs              — scheduled job management (enable/disable)
/api/TestingRoom       — testing room config + calendar links
/api/systemSetting     — system-wide settings
/api/systemMigration   — database export/import
/api/systemUpdate      — release check, version, one-click update requests
/api/emailTest         — email diagnostic tool
/api/calendarTest      — calendar diagnostic tool
/api/ai                — AI-assisted email personalization + family participation summary
```

### Key Data Relationships

- Family 1:N Child, 1:N Conversations, 1:N Appointment
- Lab 1:N Personnel, 1:N Study, 1:N Family (AssignedLab), 1:N TestingRoom
- Study M:N Personnel (through Experimenter)
- Study M:N Study (self-referencing for Prerequisites and Exclusions)
- Child M:N Child (through Sibling)
- Appointment M:N Personnel (through ExperimenterAssignment and SecondExperimenterAssignment)
- Study 1:N StudyAgeGroup

### Key Business Rules (from README)

- **Locking:** When a family is scheduled for a study, they are locked to that lab to prevent double-booking across labs.
- **Auto-Release:** Families are automatically released when their confirmed appointment has passed and is marked completed, or when a tentative schedule has no update for 2 weeks (auto-rejected).
- **Completion:** Schedules move to "Completed" status automatically based on appointment time and confirmation status.

**One-click updates:** `server/api/services/systemUpdateService.js` checks GitHub releases, backs up, and writes a request file. The separate `updater/` program (Docker or PM2 mode) installs the release and rolls back on failure. The contract is `updater/README.md`; tests run with `node --test updater/test/*.test.js`. `docker-compose.yml` uses published images; add `docker-compose.build.yml` to build local code.

## Frontend Architecture

**Screenshots:** Save all published screenshots as WebP, including guide images, README examples and every responsive size on the public site. Prefer lossless WebP for UI captures to preserve small text. Keep only the WebP files in the repository and update both `src` and `srcset` references in source templates and generated pages.

**Entry point:** `client/src/main.js` — creates Vue app with Vuetify (full component/directive import), Pinia (with `pinia-plugin-persistedstate`), Vue Router, and a global `parameters` plugin (`client/src/plugins/parameters.js`). Vuetify theme: primary `#1E40AF`, secondary `#3B82F6`, background `#F8FAFC`. Also imports `style.css` and `design-system.css`.

**Router:** `client/src/router/index.js` — hash-based routing (`createWebHashHistory`). 11 routes: Login, Home, Family, Appointment, Schedule, Personnel, Study, Settings, EmailTest, CalendarTest, Setup.

**First-run setup wizard:** A `router.beforeEach` guard forces logged-in users with `temporaryPassword && isFirstRun` to `/setup`. Conversely, navigating to `/setup` without those flags redirects to `/family`.

**State management:** `client/src/stores/` — Pinia stores with `pinia-plugin-persistedstate` for localStorage persistence.

**API services:** `client/src/services/*.js` — each file wraps axios calls to the backend (api.js for HTTP client, family.js, appointment.js, etc.).

**Views:** `client/src/views/*.vue` — one view per route, lazy-loaded.

**Components:** `client/src/components/` — reusable Vuetify-based components.

**Rich text editor:** TipTap (`@tiptap/vue-3`) with links, tables, and underline extensions. Used for email templates and conversation notes.

**Charts:** Chart.js via `vue-chartjs` for study statistics visualizations.

**Excel export:** `xlsx` (SheetJS) for data export functionality.

**Styling:** Dual-layer — Vuetify theme colors in `main.js`, CSS custom properties in `src/design-system.css` (status colors, radii, fonts, shadows). Default fonts: Fira Code (headings), Fira Sans (body).

**Path alias:** `@` maps to `client/src/` (configured in `vite.config.js`).

**Vite proxy:** `/api` requests proxied to `http://localhost:3000` (configured in `vite.config.js`). No separate CORS config needed for local dev. Note: `host: true` in Vite config exposes the dev server to the network.

**Frontend customization:** See `client/README.md` for theme, logo, font, and app name changes.

## Key Environment Variables (server/.env)

See `server/.env.example` for the full list with defaults. Core variables:

| Variable | Default | Description |
| --- | --- | --- |
| `JWT_KEY` | *(required)* | Secret for signing JWT tokens |
| `URL` | `http://localhost:8080` | Public URL included in account emails |
| `TIMEZONE` | `'America/Toronto'` | Timezone for DB connection and cron fallback |
| `DB_NAME` | `'DRDB'` | Database name |
| `DB_USER` | `'drdb'` | Database user |
| `DB_PASS` | `''` | Database password |
| `DB_HOST` | `'localhost'` | Database host |
| `DB_DIALECT` | `'mariadb'` | Database dialect |
| `FRONTEND_URL` | `http://localhost:8080` | CORS allowed origins (comma-separated) |
| `PORT` (or `port`) | `3000` | Server listen port |

AI feature variables (`AI_PROVIDER`, `LOCAL_LLM_BASE_URL`/`LOCAL_LLM_MODEL`, `AI_EMAIL_ENABLED`,
`AI_FAMILY_SUMMARY_ENABLED`, etc.) are documented separately in
`docs/AI_Email_Personalization.rst` and `docs/AI_Family_Participation_Summary.rst`,
since they're optional and shared across `server/api/services/aiProvider.js`,
`aiEmailService.js`, and `aiFamilySummaryService.js`. In Docker deployments these
are set in the root `.env` (not `server/.env`) and passed through by
`docker-compose.yml`'s `backend` service.

## Testing

Tests use Jest + Supertest. Config in `server/jest.config.js` mocks `config/general` via `server/__mocks__/generalConfig.js` (fake Sequelize instance, test DB name `DRDB_TEST`). Tests are in `server/__tests__/`.

**Note:** There are currently no frontend tests. The client has no test runner configured.

```bash
cd server && npm test               # run all tests
cd server && npx jest --verbose     # run with verbose output
cd server && npx jest path/to/file  # run a single test file
```

## Database

SQL migration scripts are in `MySQL/`. Key patches for V3 migration: `databasePatch1.01.sql`, `migrate_age_groups.sql`, `v3_patch.sql`, `v3_child_patch.sql`. Full migration guide: `migration_guide_v2_to_v3.md`. Always backup the database before running patches.

**Auto-seeding:** On startup (`server/api/models/DRDB.js`), if the `Personnel` table is empty, the seeder (`server/api/utils/seeder.js`) creates a default Lab, a default Admin (email: `admin@example.com`, password: `admin`, `temporaryPassword: 1`), and sets `SystemSetting.isFirstRun = true`. This triggers the frontend setup wizard on first login.
