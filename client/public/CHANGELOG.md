### Release v3.4.3

#### Before upgrading
* DRDB now starts only with a `JWT_KEY` of 64 hexadecimal characters. Generate one with `openssl rand -hex 32` and set it before restarting. Everyone will need to sign in again. The [security rollout guide](https://github.com/naiqixiao/DRDB/blob/v3.4.3/SECURITY_ROLLOUT.md) covers each step.
* System imports and exports are off until you set a separate `MIGRATION_KEY` and name the approved Admins in `MIGRATION_SUPER_ADMIN_IDS`. Exports also need `MIGRATION_ALERT_URL`.
* No database schema migration is required.

#### Signing in
* Admins can set **Auto-logout after inactivity** under **Settings → System → General → Operations**. Choose 5, 10, 15 (default), 30, 45, 60 or 120 minutes and select **Save Operations**. The change applies across all labs at sign-in or the next activity renewal.
* A countdown appears two minutes before automatic logout. Choose **Stay signed in** to keep working or **Sign out** to leave. Signing out also closes your session in other DRDB tabs in the same browser.
* Sessions renew while you work. Access tokens last at most 15 minutes. Background renewal preserves the inactivity deadline. If your browser sleeps long enough for the token to expire, you may need to sign in again.
* Google request failures now report the reason without exposing client secrets, tokens or email contents in logs and error responses.
* Asking for a password reset no longer changes the account. The current password works until the emailed temporary password is used, and DRDB sends at most one reset email per account every 5 minutes.

#### Admin password reset across all labs

* Admins can now select **Force password reset for everyone** under **Settings → System → General → Password security**, beside Google credentials. Installing this release does not trigger a reset.
* Before using it, test recovery email delivery and notify all labs. The initiating Admin must enter their current password, set a new password of at least 8 characters (maximum 72 bytes) and type `RESET ALL`.
* Confirmation invalidates passwords, outstanding recovery codes and sessions across all nonretired accounts. Inactive accounts stay inactive. The initiating Admin signs back in with the new password. Everyone else uses **Forgot your password?** to request an individual recovery email. No bulk email is sent.

#### Lab permissions
* The server checks each person's current role and lab when they manage studies, personnel, testing rooms and settings. PIs and lab managers manage their own lab. Graduate students and postdocs can edit studies and manage RAs and undergraduates in their lab.
* RAs, undergraduates and staff can no longer edit personnel records, including their own. Graduate students and postdocs can't edit their own either. Ask a PI, lab manager or Admin to update them.
* Only Admins can use another lab's Google account for calendar events, appointments and schedules.

#### Form fields
* Compact outlined fields now centre text, dropdown selections and chips vertically, including when chips wrap onto multiple lines.

#### Parking board
* Admins can turn the parking board on or off, choose whether it appears on the login page, hide labs and set the number of spots. The on/off switches take effect immediately.
* The public board no longer shows staff email addresses.

#### System migration
* Exports no longer include Google sign-in files. Pre-import backups are encrypted, last 14 days, and the newest is always kept.
* If an import fails partway, DRDB pauses sign-in and scheduled jobs until a backup is restored. Admins can restore one on the server without signing in. See "Undo an import" in the README.

### Release v3.4.2

#### Study invitations
* Labs can manage personal greetings for invitations separately from reminders. Staff can edit or remove the greeting before sending.
* When another draft has claimed a greeting, staff can review the invitation before sending it again. Polishing or deleting the line no longer records a greeting that was removed.

#### Administration
* Admins can test database connections and save changes for the next server restart. Operations settings cover family reply tracking, parking exclusions and automatic retirement.
* Admins can check and install Google OAuth client files in Settings. After replacing a client, reconnect the admin, lab and training accounts.
* Changing an AI endpoint's protocol, host or port requires confirmation and turns off both real-data permissions. Review existing custom destinations after upgrading and re-enter the local key if needed.

#### Compatibility
* Fixed JSON handling on MariaDB 10.5 and later and corrected demo startup.

### Release v3.4.1

#### Training mode
* New attempts include 15 scenarios grouped into family records, recruitment and contact, scheduling, and visit outcomes. Existing attempts keep their original checklist.
* Practise updating contact details, adding and correcting child records, merging duplicates and booking two studies in one visit. The practice calendar shows the experimenter for each study.
* Labs without an eligible active study can practise with fictional studies.

#### Researcher guides
* Open **Guides** to search four illustrated guides and jump directly to 20 sections. **Family replies** and **Offer times** now link to their guides.
* New HTML guides appear in the library when the client is rebuilt.

#### Administration
* Password reset logging uses the account’s lab when available. Logs without a valid lab name go to AutoLogs.

### Release v3.4.0

#### Offer Times
* **Offer times** suggests up to three visit times, checked against the room calendar, and sends the family a Google Form. It is available when rescheduling, after a no-show and in replies to family emails.
* The offered times are held as tentative calendar entries until the response is processed. Recheck availability before confirming.

#### Family Email
* **Family reply tracking (pilot)** lists parent replies and delivery failures, so staff can claim, match and resolve them. It is off until a system administrator enables it for a lab.
* An **Emails** tab on the Family and Schedule pages shows the family's history in the lab's Gmail mailbox.
* Reminders can open with a short line suited to the moment, such as a birthday or a return visit. Each lab controls this in **Settings**.

#### Training Mode
* **Enter training** gives each trainee a private workspace with fictional families and ten practice scenarios, without using a Google account.
* Admins, PIs and Lab managers can review progress in **Settings → Training progress**, and can connect an optional practice email account.

#### Family Page
* Follow-up results now show each family's full participation history, not only the open schedules.
* Children are listed by index letter. Name chips, faded edges and a "more below" button show when there are more child cards to scroll to.
* **Merge Duplicate Children** shows each child's index and participation history, to help choose the record to keep.
* The timeline and participation record show the child's index after the name.
* The family, child and notes columns are the same height.

#### Settings and Scheduling
* **Holiday mode** pauses a lab's daily researcher emails until it is turned off. Family emails and weekly reports continue.
* **AI and reminder personalization** lets an Admin choose AI providers, models and feature switches without editing server files.
* The Appointments page has quick searches for today, tomorrow, this week and follow-ups, with other filters in a side panel.

#### Upgrading
* Back up the database first. On startup the server adds the new tables and columns. If startup reports a schema error, apply the SQL file named in that error from `MySQL/`.
* **Without Docker:** the backend now requires Node.js 24 or later. Reinstall dependencies in both `server/` and `client/`.
* **Google:** a lab that connected before a feature needed a new permission (for example, Google Forms for Offer times) must reconnect in **Settings**. Enable the Google Forms API in your Google Cloud project.
* **Family reply tracking:** set `FAMILY_EMAIL_TRACKING_LABS` to the lab IDs in the pilot, then restart the backend.
* **Automatic retirement:** personnel who have not logged in for 180 days are retired (change with `PERSONNEL_AUTO_RETIRE_INACTIVE_DAYS`). PIs and Admins are never retired, and accounts are exempt until their first login after the upgrade.

### Release v3.3.0

#### Revisit Families (re-engagement)
* The Schedule page has a **Revisit families** list for the selected study: children who had an earlier appointment for it, whose schedules are all closed and who did not take part. Filter by earlier outcome (no response recorded, declined, other, or unknown for schedules closed before this release).
* Each row shows whether the child is still eligible. Children who are no longer eligible (age, contact preferences, online-only, participation rules, or study criteria) show the reason and cannot be re-engaged.
* For an eligible child, **Eligible · Book** opens a review of the family's contact history and earlier invitation, with two actions: **Add to recruitment list** keeps the child available to anyone in the lab for 30 days; **Direct book** opens the schedule dialog straight away to pick a date and time, or to follow up.
* **Follow up** sends a follow-up email that mentions the earlier contact and repeats the study description. It saves the schedule as TBD.
* Each re-engagement allows one new appointment for that child and study and sends nothing by itself. Any lab member can revoke an unused one. Re-engaged children show a **Re-engagement** badge.
* Admins, PIs, and Lab managers can require approval before re-engagement in **Settings → Family re-engagement**. Approval needs a reason and an end date, and is only possible while the child is still eligible.
* The server enforces these rules when schedules and appointments are created or changed.

#### Deferred Follow-ups
* Use **Defer follow-up** in the Schedule table to record when a family asked to be contacted again. The invitation stays open and the family stays assigned to the lab until the deferral is resolved.
* The **Deferred follow-ups** tab in **Revisit families** shows the selected study's queue, with the earliest follow-ups first. Staff can book a visit, change the date, remove the deferral, or mark a follow-up attempted.
* Starting on the follow-up date, staff receive a daily digest for due follow-ups. Recording an attempt stops those reminders and restarts the usual inactivity clock.
* The **Guide** button opens the illustrated HTML guide in a floating window at the section for the active tab. If the browser blocks the popup, the full guide opens in a dialog over the current workflow.

#### Schedule Closure Tracking
* Schedules now record how and when they were closed (automatically after no update, or by staff) and their status before closure. Existing schedules are unchanged.
* Nightly auto-completion closes stale schedules in a single transaction and logs how many it closed.

#### Scheduled Jobs
* Nightly jobs that fail are recorded in the activity log as "Scheduled Job Failed".
* The unused "Auto-Cancel Unresponsive Families" setting and its manual trigger were removed.

#### Calendar
* Appointment calendar events are created and updated by the server after the schedule saves.

#### Login Branding
* Admins can upload an animated GIF as the global logo. It plays automatically on the login screen.
* GIF login logos have rounded corners, a thin outline, and a soft shadow.

#### Upgrading
* Back up the database first. On startup the server adds the `Schedule` closure and deferred follow-up columns and creates the `ReengagementException` table. If startup reports a schema error, apply the SQL file named in that error. The deferred follow-up migration is `MySQL/migrate_schedule_deferred.sql`, which also runs when Docker initializes a fresh database volume.

### Release v3.2.4

#### Study Management
* Assign a testing room when creating or editing a study. Room assignments can also be saved or cleared in Team Logistics.
* Team Logistics explains that calendar sync uses the connected account’s primary Google Calendar when no room is assigned.

#### Personnel
* The Google Calendar field specifies that it takes the email address used for appointment invitations. Personal Zoom links show a character counter and are limited to 300 characters.

### Release v3.2.3

#### Form Validation and Saving
* Adding a child requires a Sex selection on the Family and Schedule pages. If saving fails on the Family page, the form stays open and displays an error.
* Family forms validate input before saving, including email length and English percentage. Formatted phone numbers are saved as digits.
* Personnel forms enforce required name, email and calendar fields and show server validation errors. Formatted phone numbers are saved as digits.

#### Weekly Lab Activity Report
* Lab managers, PIs, and administrators can enable a weekly lab activity report in Settings and choose a recipient; leaving the address blank uses the lab email. The report runs Mondays at 5:00 a.m. in the lab's configured timezone and is off by default.
* The email and CSV attachment summarize schedule creations and updates, E1 and E2 assignments, and estimated DRDB elapsed time for active lab members. Schedule creation is credited to the person recorded as creating it.
* DRDB time is estimated from recorded login and task events. It can include idle time and omit work outside DRDB; it is not verified active time or a substitute for reported hours. Activity counts are not hours and must not be used to automatically judge attendance or performance.
* Reports use the previous Monday-to-Monday week, contain no participant-identifying details, and include a failure notification if report generation fails.

#### Docker Setup
* Activity logs used by weekly reports now persist in a dedicated Docker volume across backend rebuilds and container recreation. Local activity logs are excluded from backend images.
* The Docker upgrade instructions include a one-time backup and restore procedure to preserve logs from existing containers before enabling the volume.

### Release v3.2.2

#### Improvements
* Studies can have a custom subject for eligible-family (introduction) emails, edited and previewed in Study Communications and the study form. Blank uses the system default. When emailing families about several studies, the composer offers each study's subject and the default.
* Upgrades add the new study column automatically at startup; no manual database change is needed.

### Release v3.2.1

#### Improvements
* Loading overlays on the Schedule, Family, and Appointments pages show when operations are in progress. Scheduling clears previous participant results before a new search.

### Release v3.2.0

#### Consistent Lab Emails
* Confirmation and schedule-update emails display appointment details in the shared themed card. The scheduling dialog includes a quick preview popup showing the final email.
* Study confirmation previews and test emails include a sample appointment date and time using the same opening as actual parent confirmations.
* Tomorrow’s staff study reminders use compact table typography, wider child/contact columns, and short joining links for improved readability.
* Settings includes complete parent and staff reminder previews with linked fictional records, an optional saved study snippet, and test sends to an entered address.
* Send sample emails from Study Communications to an entered test recipient, using the current snippet and saved lab theme/logo.
* Study Communications previews now show the saved lab email theme and footer logo, updating as snippets are edited.
* Lab administrators can choose from five email themes in Settings, upload a PNG/JPEG footer logo, preview changes, and remove the logo. Logos are embedded in sent emails.
* Lab messages share a consistent layout with the lab’s name, email, and location. Account notifications use the same layout with DRDB branding.
* Family reminders highlight appointment details, and staff reminder tables use consistent colors.
* Use **Preview email** in the composer to see the final layout before sending. Emails also include a plain-text alternative.

#### Fixes
* Older databases automatically receive the missing lab timezone column during startup, preventing a login error after upgrading.
* Emails from labs or to families whose names contain commas, quotes, or accented characters now have valid sender and recipient headers.
* The introduction email to eligible families now formats its study-information line as a proper paragraph.
* The Email Test console previews rendered emails in an isolated frame, so their styles no longer affect the rest of the app.

### Release v3.1.2

#### Fixes
* Study recruitment criteria and cards show each distinct age range once, including when duplicate records use different numeric formats. Editing or duplicating a study also starts with distinct age groups.

#### Study Participation Requirements
* Build multiple participation groups joined by **AND**. Within each group, choose **ANY (OR)**, **ALL (AND)**, or **NONE (NOT)** of the selected studies.
* Existing prerequisites become an ANY group and existing exclusions become a NONE group when editing. Removing every group removes participation requirements.
* Recruitment searches and participant eligibility displays use the same rule semantics. Participation continues to mean an appointment record, regardless of status.

### Release v3.1.1

DRDB 3.1.1 adds a department-wide board of upcoming in-person visits to the login page, to help coordinate the shared participant parking spots across labs.

#### Upcoming In-Person Visits (Login Page)
* **All labs at a glance:** The login page now lists confirmed, in-person visits for the next 7 days across every lab. Online studies are left out, since they don't need parking.
* **Organized by day and time slot:** Day chips show how many visits each day has; within a day, visits are grouped by start time, one card per family visit.
* **Opens at the current time:** The board has a fixed height and scrolls on its own. On today's view, a "Now" line marks the current time and the list opens at the next upcoming slot. Earlier slots stay available by scrolling up and are shown faded.
* **Parking spot count:** Each time slot shows how many families are arriving against the 3 available spots, and turns red when a slot is over capacity.
* **Who to contact:** Each card shows the study, its lab, and the email and phone number of the primary experimenter and the study lead.
* **Lab filter and colours:** Lab chips let you show or hide each lab's visits, and each lab has its own colour on the cards. Hidden labs still count toward the parking total, because hiding a lab doesn't free up its parking.
* **Labs with their own parking:** Labs named in the new `PARKING_EXCLUDED_LABS` setting (comma-separated lab names in `.env`) still appear on the board, but their visits are marked "no parking" and not counted toward the spots.
* **Stays up to date:** The "Now" line moves with the clock, and the list of visits refreshes every 5 minutes, so a screen left on the login page keeps showing current bookings. Refreshes keep your selected day, lab filter, and scroll position.
* **Available from every page:** After signing in, a car button in the bottom-right corner of every page opens the same board in a pop-up. Close it with the X, the Esc key, or by clicking outside it.

#### Privacy
* The board can be seen without signing in, so it shares as little as possible: caregivers appear as first name and last initial only (e.g. "Sarah K."). Family contact details, child information, and full surnames are never sent to the login page.

#### Configuration
* New optional variable `PARKING_EXCLUDED_LABS`, documented in both `.env.example` files and passed through to the backend in `docker-compose.yml`.

#### Verification
* Frontend production build completed successfully.
* Backend test suite completed successfully, including new tests for name masking, the in-person filter, and excluded labs.

### Release v3.1.0

DRDB 3.1.0 introduces two optional, human-reviewed AI assistants in the email workflow, plus secure Administrator-only full-system migration for moving an existing installation into a new Docker deployment.

#### AI-Assisted Email & Participation Insights
* **Suggest Personalization:** The email composer can generate a short, human-reviewed personalization paragraph and subject line for Introduction, Follow-up, and Thank You emails, based on a family's participation history.
* **Polish with AI:** Any email draft, of any type, can be reworded for clarity and tone with one click. The AI is instructed to change wording only — never facts, links, dates, or placeholders — and you always preview the result and choose to replace or discard it before it touches your draft.
* **Family Participation Summary:** Family Details now has an on-demand AI summary of a family's participation history, plus an advisory Likely / Uncertain / Unlikely assessment of their intention to participate, to help prioritize outreach.
* **Local-First AI:** Every AI feature defaults to a lab-hosted, OpenAI-compatible local model so participant data stays on the network. Cloud providers remain available but are restricted to training-set or de-identified data until explicitly approved.
* **Opt-in and Reversible:** Every suggestion requires an explicit accept before it changes a draft; nothing is sent automatically, nothing is persisted, and the original draft is always preserved if you dismiss a suggestion.

#### System Migration
* **Encrypted export:** Administrators can download a passphrase-protected `.drdb-migration` archive directly from Settings.
* **Complete system transfer:** Archives include the DRDB database, participant and scheduling records, system and lab settings, branding uploads, Google OAuth credentials/tokens, and runtime data.
* **Safe import:** Importing validates the archive and checksums, requires an explicit `REPLACE THIS SYSTEM` confirmation, and creates a pre-import backup before replacing the destination system.
* **Maintenance protection:** DRDB pauses scheduled jobs and temporarily blocks other API activity while an export or import is in progress, preventing migration races.

#### Docker Deployment
* **Persistent-state aware:** Migration works with the existing MariaDB and backend runtime volumes; no Docker socket access is required.
* **Database tooling included:** The backend image now includes the MariaDB command-line client used for consistent database export and restore.
* **Upgrade guidance:** Docker deployment documentation now describes rebuilding the backend image and handling migration archives securely.
* **AI configuration wiring:** AI feature settings (provider, endpoint, enablement) are now passed through to the backend service in `docker-compose.yml` alongside the existing database and auth configuration.

#### Security Notes
* Migration actions are authorized on the server using the current database role; hiding the Settings controls alone is not relied upon.
* Archives contain sensitive participant data, password hashes, and Google credentials. Store the archive and its passphrase separately in approved secure storage.
* Google may require reauthorization after import if the destination uses a different public URL.
* AI prompts and generated suggestions are never persisted, and real participant data is not sent to an AI provider until a lab explicitly enables it.

#### Verification
* Frontend production build completed successfully.
* Backend test suite completed successfully.

### Release v3.0.2

This release introduces a centralized, hierarchical timezone management system. You can now set a global system timezone or override it with lab-specific settings directly from the UI, ensuring all scheduled reminders and jobs run at the correct local time.

#### Timezone Management
* **Hierarchical Timezone Logic:** Implemented a tiered system where the configuration follows a Lab-specific > General system > Environment fallback priority.
* **General Timezone Setting:** Admins can now configure the system-wide default timezone from the new "System Settings" section.
* **Lab-specific Timezones:** Individual labs can now override the global default with their own local timezone in the Lab Profile settings.
* **Dynamic Job Rescheduling:** Scheduled tasks and reminders (Family Reminders, Auto-completion, etc.) automatically re-register themselves whenever a timezone setting is changed.
* **Visual Status:** The "Timezone" column in the Scheduled Tasks table now reflects the dynamic, effective timezone for each task.

#### Improvements
* **Settings UI:** Added a new "System Settings" section for Admins to manage global configurations securely from the frontend.
* **Database Stability:** Introduced a `SystemSetting` table for persistent global configuration and added a `Timezone` field to the `Lab` table.

#### Fixes
* **Async Job Resolution:** Fixed a `SyntaxError` and async handling issues in the job scheduler that could prevent task registration.
* **Login Sync:** Updated the login protocol to ensure the correct effective timezone is synced to the frontend state immediately.

### Release v3.0.1

This release focuses on search reliability and backend stability. We added true pagination with total counts to large search flows, made eligible-child ordering fairer and consistent, and reduced backend memory spikes in nightly jobs and reminder processing.

#### New Features
* **True Search Pagination:** Family, follow-up, appointment, and eligible-child searches now show real totals and page ranges instead of silently stopping at the first 100 records.
* **Eligible Child Rotation:** The Schedule page now uses a deterministic daily ordering for eligible children so the list rotates fairly while staying consistent for everyone on the same day.
* **Large Result Warnings:** Search screens now warn you when a result set is very large and suggest refining filters.

#### Scheduling
* **Appointment Search Pages:** Appointment search, quick date-range shortcuts, and follow-up results now support paging through the full result set.
* **Eligible Child Search:** The Schedule page now pages through eligible children across the full result pool instead of only showing the first batch.
* **Stable Family Ordering:** Family search results are now ordered consistently by newest family first so records do not jump between pages.

#### Design
* **Search Status Hints:** The Family and Schedule pages now display clearer result counts and ordering hints so users know what they are looking at.

#### Architecture
* **Batch Processing:** Reminder and nightly cleanup jobs now process records in smaller batches and use lighter queries to reduce memory pressure.
* **Bulk Updates:** Automated completion, rejection, and family-release jobs now update records in groups instead of loading full objects one at a time.
* **Search Hardening:** Several large backend search endpoints now paginate at the API level to avoid unbounded result loads.

### Release v3.0.0

DRDB v3 is a complete rewrite. We migrated the frontend to Vue 3 and built a new component library to fix the inconsistent UI issues from v2.

#### New Features
* **Multi-Age Group Criteria:** You can now set multiple age brackets for a single study, and filter participant searches by these specific ranges.
* **Study Prerequisites:** You can now require or block participants based on which studies they've already completed.
* **Duplicate Merging:** The Family page now detects duplicate family or child records and lets you merge them into a single master record.
* **Stats:** We added dashboards for overall study progress and individual researcher workloads.

#### Design
* **UI Rewrite:** We replaced the old ad-hoc styling with a unified component system to fix spacing and contrast issues.
* **Navigation:** The sidebar is wider and main pages now have sticky headers.
* **Interactions:** Added standard hover states and click feedback to buttons.

#### Teams
* **Role Badges:** Staff names now show color-coded tags based on their role (Admin, Grad Student, Undergrad).
* **Directory Sorting:** The staff list defaults to grouping people by their lab hierarchy.
* **Quick Profile:** Opening the Team page automatically pulls up your own info.
* **Assigned Studies:** Added direct links to the study management page and fixed how child age ranges are formatted.

#### Scheduling
* **Calendar Sync:** Rewrote the Google Calendar integration as a background service to fix syncing reliability.
* **Timeline UI:** Cleaned up the family history cards and medical condition tags.
* **Copy Contacts:** Added clipboard buttons next to emails and phone numbers.
* **Upcoming Appointments:** The dashboard now shows your next three scheduled visits.

#### Studies
* **Analytics:** Cleaned up the charts for recruitment metrics, drop-off rates, and workload.
* **Dialogs:** Standardized all modal windows so they share the same layout and button placements.

#### Architecture
* **Vue 3:** Migrated the entire frontend to Vue 3 (Composition API) and Vite.
* **Backend Cleanup:** Extracted scheduling and cron jobs out of the controllers and into their own background services.
* **API Docs:** Added Swagger for backend routes.
