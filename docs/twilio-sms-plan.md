# Text messaging for families (Twilio): development plan

Status: proposed, 2026-12-26. No code has been written.

## Goal

Let labs text parents as an alternative to email, for the same purposes: study invitations, follow-ups, confirmations, updates, reminders, rescheduling, offered times and thank-you notes. Parents can text back, and staff handle those replies in DRDB.

**Out of scope**

- Texting research personnel. Everything sent to staff stays on email, including alerts about incoming texts.
- Replacing Gmail or Google Calendar.
- Bulk campaigns, picture messages and voice. WhatsApp is a separate channel: see [whatsapp-setup.md](whatsapp-setup.md).

## Enrollment, preferences and opt-outs

Families already authorize phone contact when they enroll their children in DRDB. Reuse that authorization wherever it covers SMS. Families covered by the existing enrollment process need no second sign-up, and staff do not have to enter permission again.

| Question | Source of the answer |
| --- | --- |
| May this lab text this family for this purpose? | The applicable enrollment wording, evidence of enrollment and approved scope |
| Which channel should DRDB try first? | The family’s preference, then the lab default (initially Email). Reminders use booking history first. |
| Has the family declined texts? | A family-level SMS restriction or a block on the destination number |
| Has the family withdrawn from contact altogether? | Existing `Family.NoMoreContact` |

Choosing Email leaves manual SMS available when authorized. Choosing Text never grants permission or clears a block.

## Decisions needed before launch

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Which enrollment forms cover SMS? | Review the wording and evidence with the ethics board and check [Twilio's messaging policy](https://www.twilio.com/en-us/legal/messaging-policy). Confirm participating labs, recruitment, scheduling, automated reminders, replies and approved wording. Ask whether an amendment or additional authorization is needed for any cohort. |
| 2 | Is Twilio acceptable to the university's privacy office? | Review US processing, message retention, links, backups and unexpected sensitive replies alongside item 1. |
| 3 | How can DRDB establish coverage? | Map enrollment records to approved forms or cohorts. Document a single rule if all records share the same scope. Block SMS where coverage cannot be established. |
| 4 | One number per lab, or one shared? | One number and one Messaging Service per lab under one account, so replies and provider blocks can be attributed correctly. |
| 5 | Local or toll-free number? | Start verified toll-free preparation early. Compare delivery on Canadian carriers before giving families a number. Use a local number for internal testing if needed. |
| 6 | Does STOP apply to one lab or all? | Block the number across DRDB for SMS only. Keep email and overall contact restrictions independent. |
| 7 | Can Twilio reach the DRDB server? | Require signed webhooks for the pilot and use polling for recovery. Verify that missed opt-outs can be reconciled before resuming sends after downtime. |
| 8 | Who gets automatic reminders by text? | Families last contacted by text or WhatsApp about the booking, or else the invitation, or else who prefer it, plus families whose lab uses it by default when they have no preference. An eligible message channel can also replace unavailable email. |

Development with synthetic data can proceed during review. Before contacting families, document the approved scope, any required amendments and the privacy decision.

## What exists today

| Email function | Where | Text equivalent |
| --- | --- | --- |
| Manual emails (10 types) | `emailComponent.vue` → `POST /api/gmail/send` → `sendLabEmail` | New composer and send service |
| Day-before reminder | `reminder.js` `reminderEmail`, job `family-reminders` | Same job, channel chosen per family |
| Offered times (Google Forms) | `scheduleTimeOfferService.js`, `timeOfferEmail.js` | Text with one form link |
| Reply queue | `familyEmailTracking.js`, `routes/familyEmailReplies.js` | Texts appear in the same queue |
| Staff reply from DRDB | `sendFamilyReply.js` | Reply by text |
| History per schedule and family | `scheduleEmailService.timeline`, `familyEmailHistory.js` | Combined timeline |
| Preview and test sends | `gmail.js`, `LabReminderTests.vue` | Text preview and test |
| Personal openings, AI polish | `emailOpeningService.js`, `aiEmailService.js` | Not in first release |

**Staff mail that must not change:** experimenter reminders, completion and rejection prompts, deferred follow-up digests, weekly reports, offer-response notices, account emails, and the "please phone this family" notice.

### Findings that shape the design

1. **Email safeguards are partly reusable.** `loadContext` and `automatedContext` in `scheduleEmailService.js` check that a message belongs to one schedule, one family and the right lab, and that the booking has not changed. The email reservation revalidates ownership and presentation under lock. Extract those checks for SMS too. `automatedContext` alone checks booking state, generation and time, without validating all ownership relationships. The rest of that file depends on Gmail threads, subjects and Message-IDs and should not be stretched to cover texts.
2. **"Do not contact" is not checked when sending.** Neither the Gmail send route nor `getFamilyReminderSchedules` checks `NoMoreContact`. Check it before selecting any automatic reminder channel, including requests for staff to phone. Review unrelated manual email flows separately.
3. **Text content cannot be the email content.** `Study.Description`, `EmailTemplate` and `ReminderTemplate` are long HTML, and the composer's wording says "reply to this email".
4. **Phone data is loose.** `Phone` and `CellPhone` hold up to 11 characters, nothing records whether a number is mobile, and two families can share one.
5. **Families without email already have a gap to fill.** Today the lab gets an email asking staff to phone them. An eligible family can get a text instead.
6. **Merging families moves only listed tables** (`family.js`, merge). The new tables must be added there.

## Rules for texting families

Enforced on the server for every send, manual or automatic:

1. Outbound SMS is enabled for the system and lab, and opt-out synchronization is healthy.
2. The family is outside training mode and `NoMoreContact` is clear.
3. Enrollment covers the sending lab and message purpose. Derive purpose on the server. Recruitment follow-ups require recruitment coverage, even inside an existing conversation.
4. Resolve the selected phone field from the current family record. Require a valid Canadian SMS destination, no family SMS restriction, no active number block and no known provider block for this sender.
5. Invitations and recruitment follow-ups respect `NextContactDate`. Record the actor and reason for a staff override. Overrides cannot bypass authorization or suppression.
6. Send from 09:00 inclusive to 20:00 exclusive in the lab's timezone. Only a staff reply to a parent's text may override quiet hours.
7. Recheck the recipient, applicable restrictions, lab, booking, offer and rendered wording at reservation and immediately before dispatch. Invalidate stale previews. Never silently substitute a changed number.

**US numbers are blocked.** Twilio requires A2P 10DLC registration for texts to US phones.

### Content

- Say who is texting: lab and university in every first message and every automatic one.
- Include "Reply STOP to opt out" in the first message and in every invitation.
- Omit children's names by default. Allow first names only in approved templates. Never include date of birth, diagnosis, premature birth, hearing or vision information, address or internal study name. A study name alone can reveal a condition.
- Plain text only. Count segments after rendering, including links, GSM extension characters, Unicode and multipart overhead. Preserve accents in names.
- Aim for 2 segments, warn at 3, and refuse above 4.

### Establishing eligibility from enrollment

- Identify the source of enrollment evidence in Phase 0. Record the approved form version, purposes and participating labs in the implementation documentation. If versions differ, use a reliable enrollment reference or cohort mapping. Keep a reference to the evidence available for review.
- Treat unresolved coverage as "SMS eligibility unknown". Show staff the reason and retain otherwise permitted contact methods. A phone field alone cannot establish enrollment coverage.
- For cohorts needing additional authorization, use the approved enrollment or follow-up process and update the evidence reference. Do not text to solicit permission.
- Default to `CellPhone`. If the family supplies a different number, verify it belongs to the intended recipient and is covered before use. Never silently switch to `Phone` or assume a landline accepts SMS. Keep blocks on the previous number.
- On a family merge, preserve evidence, preference history and all number blocks. Retain restrictive settings and suspend SMS for conflicting records until reviewed. Keep the original recipient on historical messages.

### Legal and ethics notes (not legal advice)

- **CASL (anti-spam):** [UBC](https://universitycounsel.ubc.ca/applying-casl), [Thompson Rivers](https://www.tru.ca/general-counsel/privacy-and-access-office/casl/activities.html) and [UPEI](https://files.upei.ca/vpaf/upei_casl_list_of_activities.pdf) treat recruiting research participants as non-commercial and so outside CASL. Promotional content could change that. This plan follows consent, identification and opt-out regardless.
- **Ontario privacy law (FIPPA, and PHIPA if records came from a health provider):** ask the privacy office whether a privacy impact assessment is required, and whether hospital-recruited families have extra conditions.
- **McMaster guidance:** no published rule on texting was found. Ask the ethics board directly.

## Twilio setup

| Topic | Finding | Plan |
| --- | --- | --- |
| Local numbers | [Supported in Canada](https://www.twilio.com/en-us/guidelines/ca/sms), two-way, with no registration step listed | Consider for internal tests. Get Twilio support to confirm in writing that Canada-only traffic needs no registration. |
| Filtering | The same page says Canadian carriers filter strictly, and recommends toll-free or short codes | Track the undelivered rate during the pilot |
| Toll-free | Needs verification, including [separate privacy policy and terms links](https://help.twilio.com/articles/13264118705051) | Prepare both pages and start verification before the pilot |
| STOP | [Handled by Twilio by default](https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out) on local numbers; later sends fail with error 21610 | Keep it on, and mirror it in DRDB. Turn on Advanced Opt-Out to add ARRET and AIDE. |
| Data location | [Documented regions](https://www.twilio.com/docs/global-infrastructure/understanding-twilio-regions) are US, Ireland and Australia; none in Canada was found | Disclose in the privacy review |
| Message retention | [Body redaction](https://www.twilio.com/docs/messaging/api/message-resource) preserves other message properties. The documented 30-day backup caveat applies to deletion. | Keep provider STOP handling enabled. After durable inbound capture or final outbound reconciliation, redact bodies, retry failures and alert staff. Confirm backup retention separately. |
| Phone calls | Parents will call the number | Forward calls to the lab phone, or play a short message |

**Cost** ([Twilio's Canada price list](https://www.twilio.com/en-us/sms/pricing/ca), assumed USD): $0.0083 per segment plus a carrier fee of $0.0064 to $0.0087, and $1.15 a month per number. For example, 500 two-segment texts a month cost at most about $17, plus the number. Incoming texts cost $0.0083 per segment.

## Design

### Overview

```
Composer / reminder job / reply queue
        │  familyId, scheduleId, type (never a raw phone number)
        ▼
 sms/send.js ── rules, permission, booking check, reservation
        ▼
 sms/twilioClient.js ──► Twilio ──► parent
                            │
   webhook + poller ◄──────┘  delivery results, replies, STOP
        ▼
 sms/ingest.js ── deduplicate, match to family and schedule, queue
```

The send function takes a family, not a phone number, so there is no code path that texts staff. Admin test sends use a separate path with synthetic data, a visible [TEST] prefix, verified allowlisted destinations, rate limits and an audit trail.

### New server files

| File | Job |
| --- | --- |
| `api/services/sms/twilioClient.js` | Only file that talks to Twilio |
| `api/services/sms/phone.js` | Normalize to +1 format, accept Canadian area codes only |
| `api/services/communication/contactPolicy.js` | Shared contact restrictions, enrollment coverage and channel eligibility with reason codes |
| `api/services/communication/bookingContext.js` | Shared booking ownership and freshness checks extracted from email reservations |
| `api/services/communication/reminderDelivery.js` | Channel selection, reservation and fallback across SMS and email |
| `api/services/sms/suppression.js` | Family restrictions, number opt-outs and sender blocks |
| `api/services/sms/templates.js` | Default wording, placeholders, segment count |
| `api/services/sms/send.js` | Rules, reservation, send, result |
| `api/services/sms/ingest.js` | Incoming texts and delivery results |
| `api/services/sms/reconcile.js` | Polling, unconfirmed sends, blanking at Twilio |
| `api/models/sms.js`, `api/utils/smsSchemaPatch.js`, `MySQL/migrate_sms.sql` | Tables and upgrade, following the email tracking pattern |
| `api/routes/sms.js`, `api/controllers/sms.js` | `/api/sms` |

### Tables

| Table | Main columns |
| --- | --- |
| `SmsSender` | `labId` (unique), `phoneNumber`, `messagingServiceSid`, `enabled` |
| `CommunicationPreferenceEvent` | Append-only changes to channel, selected phone field and restrictions, with family, actor, time, source, previous value, new value and reason |
| `SmsOptOut` | One record per suppression episode, normalized phone, originating lab, source, provider event ID, blocked time, clearance time, actor and evidence. Enforce one active global block per number. |
| `SmsSenderBlock` | Sender and normalized phone, provider status and last event time. Unique per sender and number. |
| `SmsMessage` | Sender, lab, conversation, family, schedule, appointment IDs, booking generation, direction, type, body, from/to numbers, state, error, segments, actor, lifecycle timestamps and unique Twilio SID, reference and operation key where applicable |
| `SmsDeliveryEvent` | Message, provider status, error, event time and receipt time for reconciliation |
| `SmsConversation` | Sender, lab, phone, family, schedule, status, assignee, outcome, last inbound/outbound times and resolution actor/time |
| `SmsTemplate` | Lab, type, body, version, editor and approval time. Unique per lab and type. |
| `ReminderDelivery` | Unique on lab, schedule, booking generation and appointment time. Store selected channel, state, reservation time, SMS and email references, fallback reason and completion time. |

Allow null family and schedule links on inbound messages and conversations until matching succeeds. Keep provider identifiers and timestamps when redacting content.

| New column | Default | Use |
| --- | --- | --- |
| `Family.PreferredChannel` | `default` | No preference, or an explicit choice of email, text or WhatsApp |
| `Family.SmsPhoneSource` | `CellPhone` | Select `CellPhone` or a verified SMS-capable `Phone` |
| `Family.SmsDisabled` | false | Family request to avoid texts across all numbers. A false value alone never authorizes a send. |
| `Study.TextSummary` | empty | Approved plain-text invitation wording |

Reuse enrollment evidence. Add a version reference only if needed to distinguish cohorts. Keep SMS history separate from Gmail tables so it needs no Gmail identifiers.

### Sending without duplicates

Twilio's documentation shows no way to make a repeated send request safe, so DRDB must prevent duplicates:

1. Reserve the operation in the database before sending. Use a stable request ID across manual retries and double clicks. For reminders, reserve the shared delivery first and derive the SMS key from it.
2. Save the message as pending. Mark dispatch started before calling Twilio. Include a random message reference in the status callback URL.
3. On acceptance, save the Twilio SID. Merge an earlier callback for that reference instead of creating another message. A definitive refusal records the error.
4. Treat timeouts and crashes after dispatch started as uncertain. Reconcile by callback reference or SID. Number, time and body can suggest candidates for staff review but cannot prove a match.
5. Never automatically resend or switch channels while acceptance is uncertain. Surface unresolved cases in the staff queue.

### Receiving

- Validate Twilio signatures against the configured public URL for `POST /api/sms/webhook/inbound` and `POST /api/sms/webhook/status/:reference`. Check the account and sender mapping. Persist events before acknowledging them.
- Run `sms-sync` every five minutes with a durable cursor and overlapping recovery window. Both paths use the same ingestion logic. Deduplicate inbound SIDs, retain distinct status transitions and prevent late callbacks from reversing terminal results.
- During migration DRDB returns 503. After downtime, catch up before enabling outbound traffic. Alert on stale synchronization and pause outbound SMS if opt-out coverage is uncertain. Confirm recovery of provider keyword events in testing. Escalate gaps for review if polling cannot reconstruct them.

**Matching a reply.** Process opt-outs before linking. Check both normalized phone fields across current families, including families the lab has never texted. Require a unique current family and relevant lab conversation to link automatically. If multiple schedules fit, link only the family. Leave shared, removed and unknown numbers unassigned for authorized staff. Never reveal another lab's records while resolving ambiguity.

**Withdrawal and resumption**

| Event | DRDB action |
| --- | --- |
| STOP or equivalent provider keyword | Immediately block the number across all labs, even if unmatched. Record the sender block, invalidate queued sends and show an alert. Keep email preferences and `NoMoreContact` unchanged. |
| Parent asks staff to stop texting the family | Set `SmsDisabled` across the family's numbers and record the request. Apply a number block when requested. |
| Twilio error 21610 | Record the provider block and conservatively suppress the number globally pending reconciliation. |
| START | Update only the receiving sender's provider status. Record the request to resume. Keep global suppression until the approved process establishes renewed authorization for its full scope. A request limited to one lab cannot reopen all labs. |
| Documented reinstatement | An authorized reviewer records evidence and clears only the applicable restriction. Recheck all remaining blocks, enrollment coverage and current number before sending. |

Use Advanced Opt-Out's `OptOutType` when available. Do not duplicate Twilio's automatic replies. Ignore stale events that would reopen a newer block. A channel change cannot clear suppression. A reply such as "yes" never confirms or cancels a booking automatically.

### Automatic reminders

Run the shared contact and booking checks before choosing a channel. Suppress all automatic family contact, including staff phone requests, for training families, `NoMoreContact`, invalid ownership or an obsolete visit. Flag ownership mismatches for investigation. Confirm the treatment of existing appointments during ethics review.

The shared service selects the channel before checking the email template. An SMS-only study can use approved text wording independently of the email template. A usable channel requires appropriate wording, a valid destination and permission for that channel.

| First matching condition after shared checks | Action |
| --- | --- |
| Online visit and usable email, because messages carry no meeting link | Email |
| Latest accepted scheduling or invitation message for this booking, then earlier schedule history, then family preference, then lab default, if eligible | That channel |
| Usable email, including when the message channel is blocked or outside hours | Email |
| No usable email and text or WhatsApp is eligible now | Text or WhatsApp |
| No usable channel | Send the existing staff phone notice only if calling is permitted. Otherwise flag for review. |

`MESSAGE_REMINDERS_ENABLED=false` (the default) keeps reminders on email and staff notices. When the chosen channel is email and no study has a `ReminderTemplate`, nothing is sent, as before.

Choose **Settings → Automation → Rules → Family communication → Default contact method** for each lab. Email is the initial default. The scheduling dialog uses this choice for eligible drafts when a family has **No preference**. A reminder already sent by staff or awaiting confirmation for this booking on any channel suppresses automatic reminders.

On upgrade, startup changes old Email defaults to **No preference** only when the family has no recorded channel event. An explicit Email choice made without an audit entry cannot be distinguished from an old default. Review those cases before changing the lab default. The upgrade keeps recorded choices and opt-outs.

**One primary reminder per booking**

1. Atomically reserve `ReminderDelivery` before dispatch through either channel. Reuse the same key across job overlaps, restarts, preference changes and manual job runs. Respect existing Gmail reservations and pending verification.
2. Record provider acceptance separately from delivery. Keep the shared record authoritative while waiting. Update `Schedule.Reminded` silently for the same confirmed, incomplete booking generation and time on primary acceptance. Handle later fallback from the delivery record independently of the tomorrow query.
3. For a definitive SMS failure or undelivered result, reload the booking and restrictions. Skip expired, moved, cancelled or completed visits. Atomically claim at most one fallback, either eligible email or a permitted staff phone notice. Record the outcome. Never fall back on a timeout or missing delivery receipt.
4. Preserve existing email-only behaviour except for shared contact protections. Do not send SMS after an uncertain email. Track unresolved deliveries for staff review.

## Message types

Default wording, editable per lab. `{lab}` includes the university name.

| Type | Draft |
| --- | --- |
| Introduction | {lab}: We have a new research opportunity for your family. {textSummary} Interested? Reply here or call {phone}. Reply STOP to opt out. |
| Follow-up | {lab}: Still interested in our study? Reply with days that suit you. Reply STOP to opt out. |
| Confirmation | {lab}: Your visit is booked for {when}. {where} Reply here with questions. |
| ScheduleUpdate | {lab}: Your visit is now {when}. {where} |
| Reminder | {lab}: A reminder of your visit tomorrow, {when}. {where} Reply if you need to change it. |
| Reschedule, cancelledReminder, noShowReminder | {lab}: We'd be happy to find a new time for your visit. Which days suit you? |
| TimeOffer | {lab}: Please pick a time for your visit by {deadline}: {formLink} |
| ThankYou | Thank you for visiting {lab}! |

- Append the opt-out instruction to any first message that lacks it before preview and segment counting.
- Use a short approved location for `{where}`. Include online meeting or form links only after privacy review. Use the plain offer link and revalidate its deadline and booking at send time.
- Long directions and transport notes stay in email. Staff can intentionally send a confirmation both ways.
- Invitations require approved `TextSummary` wording.

## Screens

| Screen | Change |
| --- | --- |
| Schedule dialog | Email / Text / WhatsApp switch above the composer, starting on the family's preferred channel or the lab default when eligible. If Text is unavailable, say why. |
| New `textComponent.vue` | Plain text box, segment count, phone-style preview, Send. Kept apart from `emailComponent.vue`, which is already about 1,300 lines. |
| Family page | No preference, Email, Text or WhatsApp, selected phone field, SMS availability and reason, separate “Do not text” and “Do not contact” controls, read-only number block alert, preference history and combined timeline |
| Reply queue | Texts beside emails with a channel icon, plus reply, assign, link and resolve |
| Study page | "Text summary" field with segment count |
| Settings → Text messages | Lab number, on/off, wording, test send, recent failures. Editing limited to Admin, PI and Lab manager. |
| Appointment list | Flag for an undelivered text |

Staff learn about new texts from the queue badge, and optionally by email. The alert names the schedule, not the message content.

## Security and privacy

- Twilio keys live in `server/.env` (`TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY`, `TWILIO_API_SECRET`, `TWILIO_AUTH_TOKEN`), and in the root `.env` and `docker-compose.yml` for Docker. The browser never receives them.
- `SMS_ENABLED=false` by default. Keep separate outbound and automatic reminder switches. An emergency outbound shutdown must leave inbound replies, opt-outs and reconciliation running for configured senders.
- Never log message text or full phone numbers. Show only the last four digits.
- Lab access follows the email rules: own lab, or Admin.
- Approve retention periods for bodies, metadata, evidence, suppression history, exports and backups. Update the migration warning. Keep outbound traffic off after restore until reconciliation. Do not download unexpected MMS attachments.
- Cap daily messages and segments per lab. Track actual charges and alert on unusual spending or redaction failures.
- Do not send texts to an outside AI provider.

## Delivery phases

### Phase 0 — Governance and setup
- [ ] Document enrollment coverage by cohort, purpose and lab, including the evidence source. Resolve ethics and privacy questions and complete any required amendments.
- [ ] Confirm sender registration, webhook reachability, retention rules and the reinstatement procedure.
- [ ] Set up an internal test number and install Jest in this checkout.

### Phase 1 — Foundation
- [ ] Add tables, migration, enrollment lookup, family preferences, suppression, merge handling and shared booking checks.
- [ ] Implement templates, the fake provider and demo safeguards.
- **Done when** covered families need no duplicate permission entry, unknown coverage blocks SMS, real sends are disabled and email tests pass.

### Phase 2 — Internal two-way testing
- [ ] Build the composer, settings, reservations, signed webhooks, recovery, STOP processing and reply queue.
- [ ] Test only with synthetic data and allowlisted internal numbers.
- **Done when** staff can handle replies, recover from outages and demonstrate global suppression across two test senders.

### Phase 3 — Appointment pilot
- [ ] After approvals, enable one lab for manual confirmations, scheduling updates and replies. Train staff on linking, withdrawal and escalation.
- [ ] Enable queue alerts, assignment, combined history and failure monitoring.
- **Done when** staff can resolve replies without guessing identity and every pilot send has documented eligibility.

### Phase 4 — Automatic reminders
- [x] Add shared reservations, channel choice and controlled fallback (`reminderDelivery.js`, jobs `family-reminders` and `reminder-follow-up`).
- [ ] Show failed and unresolved reminders on the appointment.
- **Done when** every reminder decision is tested, including crashes and overlapping jobs across channels.

### Phase 5 — Recruitment and expansion
- [ ] Enable invitations and follow-ups only for covered cohorts. Add study summaries, thank-you notes and approved time offers.
- [ ] Review delivery, costs, opt-outs, reply times and unresolved sends before adding labs. Investigate any unauthorized, misdirected or duplicate sends before expanding.
- [ ] Update the staff guide, README, CLAUDE.md and changelog.

### Later, if wanted
Personal openings, AI polish, training-mode practice for texts, French wording, sending at a chosen time.

## Testing

| Area | Must prove |
| --- | --- |
| Rules | Each rule blocks on its own, on the server, for manual and automatic sends |
| Enrollment | Existing covered families need no new entry. Unknown cohorts, excluded labs and unauthorized purposes cannot receive SMS. |
| Preferences | Email defaults, authorized manual SMS, number changes, stale previews, conflicting merges and preserved blocks |
| Staff exclusion | No staff notice can reach the text service |
| Duplicates | Double clicks, overlapping jobs, timeout, restart and preference changes cannot dispatch a second primary reminder |
| Booking changes | A visit moved after preview or during the job is not texted with old details |
| Webhooks | Bad signature refused; repeats and out-of-order results handled |
| Matching | Shared number, two schedules, unknown number, changed number |
| Opt-out | Unmatched STOP, cross-lab suppression, limited START, 21610, delayed events, stale sync and recovery with outbound disabled |
| Time | 9:00 and 20:00 limits, daylight saving, labs in different timezones |
| Email | Eligible email-only families retain existing behaviour. No phone or email fallback for shared restrictions. Test SMS without an email template. |
| Fallback | Late failure after rescheduling, repeated failures, uncertain delivery and concurrent fallback workers |
| Privacy | Cross-lab access denied, restore and demo sends blocked, unexpected MMS ignored and redaction failures surfaced |

- Put tests in `server/api/services/__tests__/`, which git tracks. `server/__tests__/` is ignored and is missing from this checkout.
- Add a fake Twilio to `server/demo/`. The real-Google demo must refuse to send texts, as `realGuard.js` does for email.

## Risks

| Risk | Response |
| --- | --- |
| Privacy office rejects US processing | Learn this before Phase 2. `twilioClient.js` is the only file tied to Twilio, so another provider can be swapped in. |
| Carriers filter messages | Test on Bell, Rogers and Telus; move to toll-free |
| Text reaches the wrong person | Verify changed numbers, recheck restrictions and minimize identifying content |
| Texts go unanswered | Shared queue, assignment and staff alert before the pilot |
| Email breaks | Regression-test shared booking checks, reminder delivery and queue handling |

## Who builds what

Pi worker: phone rules, templates, segment counting, the fake Twilio, settings and display screens. Claude, with Pi review: sending, enrollment coverage, suppression, webhooks, matching, reminders and database changes, because mistakes there reach real families.
