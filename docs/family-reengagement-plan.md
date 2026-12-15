# Family re-engagement implementation plan

## Goal

Let staff reconsider a child for a study they were already invited to, without weakening family contact preferences or losing recruitment history. Make the difference between "the family declined" and "the invitation was closed automatically with no response" visible, without asking staff to update statuses routinely.

## Decisions needed before build

| Decision | Recommendation |
| --- | --- |
| Who may grant and revoke an exception | **Implemented:** granting needs an Admin, PI or Lab manager, for their own lab's studies. Any active lab member can view and revoke. |
| When an exception can be granted | **Implemented:** only while the child is still eligible for the study: age, contact preferences (no-contact, next-contact date, online-only), participation rules, and the ASD, hearing, vision, premature-birth and illness criteria. |
| Default expiry for an exception | **Implemented:** 30 days by default, at most 365 |
| Age overrides | Deferred; not in scope |
| Backfill classification of old `Rejected` records | Only via the heuristic in "Historical records", after a dry run reviewed by staff |

## Current behavior

### Status lifecycle

`Schedule.Status` has nine enum values, but current code writes only six. `Interested` and `Left a message` are dialog choices saved as `TBD`; `Rescheduled` appears only in legacy data.

| Action (dialog) | Stored `Status` | `Completed` | Family lab lock |
| --- | --- | --- | --- |
| Create: Confirmed | `Confirmed` | 0 | locked |
| Create: Interested / Left a message | `TBD` | 0 | locked |
| Create: Rejected | `Rejected` | 0 | locked |
| Update: Update appointment time | `Confirmed` | 0 | locked |
| Update: Reschedule (need to follow-up) | `Rescheduling` | 0 | locked |
| Update: No Show / Cancelled | unchanged label | 1 | released |
| Update: Completed | stays `Confirmed` | 1 | released |

Sources: `client/src/components/appointmentDetails.vue` (`statusOptions`), `client/src/components/scheduleDialog.vue` (`newSchedule`, `updateSchedule`), `server/api/services/scheduleService.js` (`createSchedule`, `updateSchedule`), `server/api/controllers/schedule.js` (`complete`).

Staff can set `Rejected` **only when creating** a schedule; the update menu does not offer it.

### Automatic processing

`autoCompletion` in `server/api/controllers/autoCompletion.js` runs as the nightly job `past-appt-completion` (there is no HTTP route for it). The former auto-cancellation process has been removed; step 2 below covers the same schedules.

| Step | Selects | Writes |
| --- | --- | --- |
| 1 | `Confirmed`, `Completed=0`, appointment older than `autoCompletionDays` (default 2) | `Completed=1` |
| 2 | `TBD`/`Rescheduling`/`No Show`/`Cancelled`, `Completed=0`, `updatedAt` older than `staleScheduleDays` (default 13) | `Status=Rejected`, `Completed=1`, and (since delivery step 1) `ClosedBy`, `ClosedAt`, `StatusBeforeClosure` |
| 3 | `Rejected`, `Completed=0` (schedules created as Rejected) | `Completed=1` |

Thresholds are per lab, clamped to 1–14 days. Because manual No Show/Cancelled already set `Completed=1`, step 2 in practice closes `TBD` and `Rescheduling`. Families are released separately by `release-old-families` (`family.js` `releaseFamilyNew`).

**Consequence:** a `Rejected` status means either a decline at creation or an automatic closure by step 2. For schedules closed before delivery step 1, the original status is lost.

### Recruitment exclusion

`server/api/controllers/child.js` excludes any child with an appointment for the selected study, whatever its outcome (`pastParticipants`). The same rule appears client-side in `appointmentDetails.vue` ("Child already has an appointment for this study") alongside `client/src/assets/JS/studyEligibility.js`.

## Design

### 1. Record how a schedule was closed

Add three nullable columns to `Schedule`:

- `ClosedBy`: `auto-completion` | `staff`
- `ClosedAt`: datetime
- `StatusBeforeClosure`: the status at the moment of automatic closure

Step 2 keeps writing `Status=Rejected, Completed=1` and sets these columns in the same `update`. Creating a schedule as `Rejected` sets `ClosedBy=staff`, `ClosedAt=now`.

Keeping `Rejected` means existing consumers (about 30 references across dashboards, charts, reminders, follow-ups and family release) behave exactly as now; no consumer audit or rework is needed.

Add the columns with a startup schema patch in the style of the existing `studySchemaPatch`/lab patches, plus an equivalent SQL script in `MySQL/`.

### 2. Derived outcome

| Data | Shown as |
| --- | --- |
| `ClosedBy=auto-completion`, `StatusBeforeClosure=TBD` | No response recorded |
| `ClosedBy=auto-completion`, other prior status | That status, marked "auto-closed" |
| `ClosedBy=staff`, `Rejected` | Declined |
| `Rejected`, `ClosedBy` empty | Unknown (historical) |
| Any other status | That status |

"No response recorded" counts automatic closures from TBD. A TBD invitation can include attempts where the family expressed interest.

Implement this as one server function, returned with search results; the client only displays it.

### 3. Re-engagement exceptions

Age, `NoMoreContact`, online-only, next-contact dates and study criteria stay outside this mechanism. That leaves exactly one exclusion an exception can lift: **a prior appointment for this study.** So an exception is a simple record:

`ReengagementException(id, FK_Child, FK_Study, Rationale, DirectRecruitment, CreatedBy, CreatedAt, ExpiresAt, RevokedBy, RevokedAt, FK_Appointment_Used)`

- By default, any active lab member can add an eligible child to recruitment from **Revisit families**. A direct recruitment record expires in 30 days and covers one new appointment.
- **Settings → Family re-engagement** lets an Admin, PI, or Lab manager require explicit approval for their lab. Existing explicit approvals remain usable. Direct recruitment records cannot be used while approval is required.
- An authorization must have time remaining, no revocation and no linked appointment.
- **Creation is idempotent:** an eligible retry returns an active record that satisfies the requested action.
- **Single use:** set `FK_Appointment_Used` when the new appointment is created; a further attempt needs a new exception.
- Creating an exception sends no email or other outreach.
- Original schedules and appointments are never modified or deleted.

### 4. Enforcement

- **Recruitment search** (`child.js`): when building `pastParticipants`, drop children with an active exception for the study. All other filters apply unchanged.
- **Appointment creation and edits** recheck closed history, current eligibility, the family’s contact preferences and the lab’s approval setting before booking. The appointment and single-use authorization commit together. Calendar sync runs after the schedule saves.
- Rescheduling an existing appointment preserves its ID and its link to the authorization used to book it.
- **Client** (`appointmentDetails.vue`, `studyEligibility.js`): show "re-engagement allowed" instead of the prior-appointment reason when an active exception exists.

### 5. Review endpoint

`GET /api/reengagement/candidates?study=&outcome=&limit=&offset=&trainingMode=`: children excluded from the study only by a prior appointment, plus any other remaining blockers for display. Each row shows child, family, last schedule (with "Schedule created" date, labelled as such), derived outcome, family contact history, next-contact date and any active authorization. Apply the requester's lab access and stable ordering (`ClosedAt`, then `id`).

`POST /api/reengagement` records direct recruitment or explicit approval according to the lab setting. Active lab members can revoke an unused authorization via `DELETE /api/reengagement/:id`.

## Interface

### Release 1: Schedule page

- **Revisit families** beside the study recruitment controls in `client/src/views/Schedule.vue`.
- The list defaults to **All** so that historical invitations appear. The outcome dropdown can narrow it to no response recorded, declined, other or unknown.
- The child name opens a dialog showing the earlier outcome, last recorded family contact, the count of family contact log entries, automatic TBD closures and any current blockers. When approval is required, approvers can approve for another researcher or approve and add the child to their own recruitment list.
- The dialog states that no message is sent.
- Children with remaining blockers (age, contact restrictions) are shown, but the button is disabled with the reason.

### Release 2: Family page

- In `client/src/views/Family.vue`, show the derived outcome on past schedules, plus exception history.
- Add a "Revisit for study…" entry point that opens the same dialog component.

An exception indicator on the Appointment page is optional: a tooltip on the badge of the new appointment is enough.

## Historical records

Old `Rejected` schedules with no `ClosedBy` remain **Unknown** by default. A classification is possible because staff can only set `Rejected` at creation:

- `updatedAt − createdAt` ≤ 2 days (step 3 bumps `updatedAt` the next night): probably declined at creation.
- `updatedAt − createdAt` ≥ the lab's `staleScheduleDays`: probably auto-closed.

This separates cleanly only where the lab's threshold is well above 2 days. Before any backfill, produce a dry-run report of counts per lab, have staff spot-check it, and write only the confident cases. The prior status of auto-closed records cannot be recovered, so they become "auto-closed, prior status unknown", not "No response recorded".

## Validation

- **Step 2:** each of `TBD`, `Rescheduling`, `No Show`, `Cancelled` with `Completed=0` gets `Rejected`, `Completed=1`, `ClosedBy`, `ClosedAt` and `StatusBeforeClosure`. Lab-specific thresholds and opt-outs are respected; a second run changes nothing.
- **Create as Rejected** sets `ClosedBy=staff`; step 3 still completes it.
- **Derived outcome:** one test per row of the outcome table.
- **Exceptions:** an active one admits the child to search and to creation; an expired, revoked or used one does not. Creation is idempotent. An exception for one child or study does not affect another.
- **Blockers:** age, `NoMoreContact`, online-only and next-contact dates still block with an active exception.
- **Server enforcement:** a direct `POST` to schedule creation for a previously invited child without an exception is rejected.
- **Access:** a user from another lab cannot list or create exceptions.
- **No outreach:** creating an exception sends no email.
- Run `npm test` in `server/` and `npm run build` in `client/`, then manually walk through release 1 with representative records.

## Delivery sequence

1. **Done:** closure columns (`scheduleSchemaPatch.js`, `MySQL/migrate_schedule_closure.sql`), step 2 (`closeStaleSchedules` in `autoCompletion.js`), create-as-Rejected and reopen handling (`applyClosureFields` in `scheduleService.js`), derived outcome (`api/utils/scheduleOutcome.js`), tests.
2. **Done:** `ReengagementException` table (created by sync; `MySQL/migrate_reengagement_exception.sql`), `api/services/reengagementService.js`, `/api/reengagement` endpoints, enforcement in recruitment search (`child.js`), `scheduleService.createSchedule`/`updateSchedule` and `POST /api/appointment/add` (each in a transaction), client `appointmentDetails.vue` lets the study be picked, tests. The candidates list leaves out children with a schedule for the study still open, and children who took part.
3. **Done:** **Revisit families** button on the Schedule page (`RevisitFamiliesDialog.vue`), shared review dialog (`ReengagementReviewDialog.vue`): direct recruitment, approval, revocation and blockers. Adding a child opens their record with a **Re-engagement** badge. The synthetic browser walkthrough covered direct recruitment, a booking conflict and approval for another researcher.
4. Family page history and entry point (release 2).
5. Optional: historical dry-run report and confident backfill.

