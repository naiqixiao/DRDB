# Deferred availability ("unavailable now, available later") implementation plan

## Goal

A family that answers an availability request with "not now, but we could later" is currently treated the same as silence: their `TBD` schedule is auto-closed to `Rejected` after `staleScheduleDays` (default 13) of inactivity, derived outcome "No response recorded". Their positive commitment goes unrecorded, re-booking them for the same study later needs a manual re-engagement exception, and nobody is told when to call back. This plan records the commitment on the schedule, exempts it from the 13-day clock until the family's date passes, and reminds staff when the date arrives.

Builds directly on `docs/family-reengagement-plan.md` (closure columns, derived outcomes, re-engagement exceptions, Revisit families).

## Decisions

| Decision | Choice |
| --- | --- |
| Where the deferral lives | `Schedule.DeferredUntil` (DATEONLY) + `Schedule.DeferredNote` (TEXT). Per study invitation, not family-wide. No new `Schedule.Status` enum value (same deliberate constraint as the re-engagement plan). |
| Effect on the 13-day auto-close | Any schedule with `DeferredUntil` set is **exempt** from step 2, even after the date passes, until staff resolve it (book, end, remove the deferral, or **Mark follow-up attempted**). Marking the attempt clears `DeferredUntil`, records `FollowUpAttemptedAt/By`, and restarts the normal inactivity clock. |
| What the schedule does meanwhile | Stays open (`TBD`/`Rescheduling`, `Completed=0`). The family keeps the lab lock; when they call back staff simply book it — **no re-engagement exception needed** because the schedule was never closed. |
| How it is recorded | Dedicated endpoint `POST /api/schedule/defer` from the schedule results table (Follow-ups live there). Generic create/update paths ignore client-sent deferral fields, like closure fields. Booking (→`Confirmed`) or ending (`Rejected`/`Cancelled`/`No Show`) a deferred schedule clears the deferral. |
| Outcome when it finally lapses | New derived outcome `deferred`, labelled **"Deferred — lapsed"**, when auto-closed with `FollowUpAttemptedAt` (or a legacy `DeferredUntil`) set — replaces the misleading "No response recorded" for these families. |
| Internal reminder | New nightly-safe cron job `availability-resume-prompt` (staff email, same "prompt" pattern as Auto Completion/Auto Rejection prompts). No family outreach is ever triggered by a deferral. |
| Family-level "busy until" | Still `Family.NextContactDate` (unchanged semantics). A future deferral hides the schedule from Follow-ups until its date; the two mechanisms compose. |
| Already-lost families (closed before this feature) | Not backfilled. Revisit families + exceptions already cover re-recruiting them; "Deferred — lapsed" only appears for closures recorded after this ships. |

## Current behavior (verified)

| Mechanism | Location | Behavior |
| --- | --- | --- |
| 13-day close | `autoCompletion.js` step 2 `closeStaleSchedules` | `TBD`/`Rescheduling`/`No Show`/`Cancelled`, `Completed=0`, `updatedAt` older than cutoff → `Rejected, Completed=1, ClosedBy=auto-completion, StatusBeforeClosure=…` |
| Derived outcome | `api/utils/scheduleOutcome.js` | auto-closed TBD → "No response recorded"; staff `Rejected` → "Declined" |
| Recruitment exclusion | `child.js` `pastParticipants` | any appointment for the study excludes the child; `ReengagementException` lifts it |
| Revisit candidates | `reengagementService.listCandidates` | children whose schedules are **all closed**; open `TBD` deliberately excluded (directly bookable) |
| Family lab lock release | `family.js` `releaseFamilyNew` | families with `Completed=1` schedules and no schedule touched in the last 2 weeks get `AssignedLab=null` |
| Follow-ups list | `schedule.js` `searchFollowUps` | `TBD`/`Rescheduling`/`No Show`, gated by `Family.NextContactDate` |

Gaps: no way to record "unavailable until X"; step 2 mislabels the positive answer; nothing tells staff when to call back; a long-held schedule could be released by `releaseFamilyNew` after 2 quiet weeks.

## Design (release 1 — implemented)

> Implemented behaviour differs from the first draft in three places, reflected below: active deferrals never auto-close; staff resolve them with **Mark follow-up attempted**; and a **Deferred Follow-ups** tab in the Revisit families dialog lists each study's queue (`GET /api/schedule/deferred-follow-ups`).

### 1. Schema

`Schedule` gains two nullable columns, added by the existing startup patch (`api/utils/scheduleSchemaPatch.js`, same helper and errno-1060 concurrency safety) plus `MySQL/migrate_schedule_deferred.sql`:

- `DeferredUntil` DATEONLY — the date the family can participate again.
- `DeferredNote` TEXT — what the family said (optional, ≤ 2000 chars).

### 2. Recording: `POST /api/schedule/defer`

`{ id, DeferredUntil, DeferredNote }`. Admin-side only, no email.

- `DeferredUntil` empty → clears the deferral (both columns null).
- Otherwise must be a real `YYYY-MM-DD` date within today … today + 365 days; `DeferredNote` trimmed, max 2000 chars. 400 on invalid.
- Only an **open** schedule (`TBD`/`Rescheduling`, `Completed=0`) can carry a deferral: unknown id 404, anything else 409.
- Logs `Schedule Deferral` for the activity log.

Generic create/update paths call a new `applyDeferralFields` beside `applyClosureFields`: client-sent deferral fields are dropped, and an update moving the schedule to `Confirmed`/`Rejected`/`Cancelled`/`No Show` clears any stored deferral. `Rescheduling` and status-free edits preserve it.

### 3. Auto-close exemption

Both the step 2 selection query and the re-check inside `closeStaleSchedules` require `DeferredUntil` to be null, so an active deferral is never closed. After **Mark follow-up attempted** (`POST /api/schedule/defer` with `Attempted: true`, `DeferredUntil: null`) the schedule is an ordinary open invitation again and closes after `staleScheduleDays` of inactivity, keeping `FollowUpAttemptedAt`, which flips its derived outcome.

### 4. Derived outcome

`scheduleOutcome.js` adds `deferred` ("Deferred — lapsed"): a `Rejected` schedule closed by `auto-completion` that carries `FollowUpAttemptedAt` (or `DeferredUntil`). `reengagementService` fetches these columns for candidate rows so the Revisit dialog shows and filters them (new "Deferred — lapsed" option).

### 5. Family lock and follow-ups

- Every path that clears `Family.AssignedLab` (`releaseFamilyNew`, `releaseFamily`, `complete`, create/update to an ending status) skips families with an open deferred schedule (`withoutDeferredFollowUp`), so a long-held commitment keeps the family's lab.
- `searchFollowUps` hides schedules deferred to a future date (staff must not contact before then); they re-appear automatically on the date.

### 6. Internal reminder — `availability-resume-prompt`

`reminderService.getAvailabilityResumeData(labId)` + `buildAvailabilityResumeBody` + `reminder.availabilityResumeReminder`, mirroring the Auto Rejection prompt:

- Selects open `TBD`/`Rescheduling` schedules in the lab with `DeferredUntil <= today` (lab timezone), groups by the schedule's `ScheduledBy` researcher (deferrals whose researcher is inactive, retired or has no email go to the lab account, since they never auto-close), sends at most one digest per recipient per lab-local day (`AvailabilityPromptedAt` + a `SystemSetting` delivery marker), emails from the lab account with the "Staff reminder" layout: study, parent, contact, "available from", what they said.
- Registered in `jobs/scheduler.js` daily at 9:40, lab-scoped and editable via the existing per-lab job settings (repeats daily while unattended until staff book it or it lapses; matching the Auto Rejection prompt's tolerance for repeats).
- HTTP trigger `POST /api/reminder/availabilityResumeReminder` alongside the other prompts.

### 7. Client

- `ScheduleTableNew.vue`: "Unavailable until {date}" chip (note in tooltip) on the status cell of open deferred schedules; an extra row action (clock icon, open `TBD`/`Rescheduling` only) opening a small dialog: date field (today…+365d) + note + Save / "Remove deferral". Saves via `schedule.defer` and merges the result into the row through the existing `updatedSchedule` event.
- `RevisitFamiliesDialog.vue`: "Deferred — lapsed" outcome option and warning-colored chip.
- No change to the booking dialog's status menus; the update path preserves/clears deferrals server-side.

## Out of scope (later)

- Pre-granting a `ReengagementException` when a deferral lapses (currently staff use Revisit families as before).
- Family page (re-engagement plan release 2) showing deferrals.
- Backfill of pre-feature closures.
- Auto-emailing the family when their date arrives — deferrals must never trigger outreach.

## Validation

- `closeStaleSchedules` and step 2 selection carry the `DeferredUntil` OR-condition; a second run changes nothing.
- `applyDeferralFields`: create ignores; Confirmed/Rejected/Cancelled/No Show clears; `Rescheduling`/status-free preserves.
- `defer` endpoint: set, clear, invalid/past/>365d dates, closed schedule 409, unknown 404, note cap.
- Outcome: auto-closed with `DeferredUntil` → deferred; without → unchanged (no-response etc.).
- `releaseFamilyNew`: future-dated deferral counted as on-going (family not released).
- Reminder: due-date selection, researcher grouping, staff email, no family recipients.
- `npm test` (server) and `npm run build` (client).
