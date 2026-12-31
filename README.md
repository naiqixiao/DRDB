# DRDB: Developmental Research Database

> “My shift changed. Could we come on Friday instead?”

The parent’s message arrives after the assistant who booked the visit has gone
home, and you are covering the inbox. Which child is coming in? Has anyone
replied? Is the room free? What will the next assistant see when they start
tomorrow?

DRDB is a self-hosted, open-source (MIT) system that manages a research team’s
participant pool, recruitment, visits and communication in one shared record.
**Research takes place in a world of change. Its infrastructure should keep the
science constant.** A study can run for years. During that time a lab may move
online, a family may welcome another child, a visit may fall through and a
student researcher may graduate. DRDB helps a research team keep its practices
consistent as circumstances change, so the answer to that message lives in the
record, not in one person’s memory. If you take over a shift, you can see what
the family asked for, what your colleague agreed to and what still needs
attention.

[Website walkthrough](https://naiqixiao.github.io/DRDB/#communication) ·
[Install with Docker](#docker-deployment) ·
[Lab handbook](https://mcmaster-baby-lab.github.io/handbook/DRDB) ·
[Report an issue](https://github.com/naiqixiao/DRDB/issues) ·
[Cite DRDB](#cite-drdb)

The [researcher changelog](CHANGELOG.md) distinguishes released features from work in development.

## Where to start

| You are… | Read |
|---|---|
| A new assistant in a lab that already runs DRDB | Nothing to install. Ask your lab manager for the address and an account, work through [Training mode](#training-mode) before contacting a family, then follow the [lab handbook](https://mcmaster-baby-lab.github.io/handbook/DRDB). |
| Covering a shift or a colleague’s inbox | [A visit changes during a shift](#a-visit-changes-during-a-shift), then [Family reply tracking (pilot)](#family-reply-tracking-pilot). |
| A PI or lab manager deciding whether DRDB fits your lab | [Why DRDB exists](#why-drdb-exists), [Four design decisions](#four-design-decisions) and [Key technical points](#key-technical-points). |
| Setting up DRDB on your own computer or for a lab | [Docker deployment](#docker-deployment), then [Connect Google](#google-workspace-setup). |
| An admin, PI or lab manager running an installation | [Running a lab installation](#running-a-lab-installation). |
| A developer or IT staff member | [For developers and maintainers](#for-developers-and-maintainers) and [`CLAUDE.md`](CLAUDE.md). |

## Contents

- [A visit changes during a shift](#a-visit-changes-during-a-shift)
- [What do I need to do?](#what-do-i-need-to-do)
- [When plans change](#when-plans-change)
- [One system, different responsibilities](#one-system-different-responsibilities)
- [What remains under your lab’s control?](#lab-control)
- [Following one family](#following-one-family)
- [Training mode](#training-mode)
- [Why DRDB exists](#why-drdb-exists)
- [Four design decisions](#four-design-decisions)
- [How it works](#how-it-works)
- [History](#history)
- [In use](#in-use)
- [Key technical points](#key-technical-points)
- [Docker deployment](#docker-deployment)
- [Google Workspace setup](#google-workspace-setup)
- [Running a lab installation](#running-a-lab-installation)
- [For developers and maintainers](#for-developers-and-maintainers)
- [Cite DRDB](#cite-drdb)
- [References](#references)

---

## A visit changes during a shift

Start with the message at the top of this README: a parent asking to move a
visit. Everything the team needs to answer it — and to answer the next one —
belongs in the record.

[<img src="client/public/guides/screens/replies-table.webp" width="900" alt="Family Communication on Study appointments: three families, their appointments, the latest parent reply time, and statuses New, In progress and Waiting for parent with owner names">](client/public/guides/screens/replies-table.webp)

*Which families are waiting for an answer, and who has picked up each reply?
Fictional data. Family reply tracking is a pilot: it is enabled per lab and
covers that lab’s confirmations, schedule updates and reminders sent after it
starts. See [Family reply tracking (pilot)](#family-reply-tracking-pilot).*

1. **Find the message.** Open **Study appointments → Family Communication**.
   DRDB matches replies in tracked threads when it can. Check the lab mailbox
   for new threads and messages outside the pilot.
2. **Check who is handling it.** Claim an unassigned reply or coordinate with
   its owner. For **Needs appointment match**, claim the item in **Family
   replies** and verify the family, child and visit before linking it.
3. **Check the existing booking.** Use **Preview** and **Open appointment**.
   “Friday” leaves the hour open. Ask which times work before promising one.
4. **Choose the right scheduling path.**
   - **Friday at 11 is agreed.** Check the room and experimenter, edit the
     existing appointment, save the new time and add a short note.
   - **The family needs options.** If the confirmed visit can no longer go
     ahead, choose **Reschedule (need to follow-up)** and save. This changes
     the current booking. Skip the separate email if replying in the thread.
     Use **Offer times** to suggest up to three options. DRDB releases tentative
     calendar entries when it processes the response. Recheck availability
     and confirm the chosen time on the original booking.
5. **Leave a clear handoff.** Check whether the family has already received
   the update. If necessary, confirm the details in the same thread. Use
   **Waiting for parent** if you need an answer. Otherwise record the outcome
   and **Resolve**.

[<img src="client/public/guides/screens/reply.webp" width="490" alt="Practice reply confirming Friday at 11 with the after-sending status set to Keep in progress">](client/public/guides/screens/reply.webp)

*Practice example. Check the recipient, saved date and time, and the next action before sending.*

## What do I need to do?

| Researcher’s task | What DRDB brings | Why it matters |
|---|---|---|
| Find a family to invite | Sibling links, age windows, prior participation and randomized eligible lists | Check which child qualifies, and why, before making contact ([Following one family](#following-one-family)) |
| Coordinate across studies | Contact history, participation preferences, study exclusions and access roles | See earlier decisions and check whether another invitation is appropriate ([How it works](#how-it-works)) |
| Arrange a visit | Time offers, room conflicts, experimenter assignments and scheduling | Distinguish a preference from a confirmed booking ([A visit changes during a shift](#a-visit-changes-during-a-shift)) |
| Cover a colleague’s inbox | Family replies, ownership, matching and outcomes | See what is pending and avoid answering twice ([Family reply tracking (pilot)](#family-reply-tracking-pilot)) |
| Return to a conversation | Deferred follow-ups, due reminders and revisit review | Respect a requested pause and reassess eligibility before renewed contact ([Recruitment and scheduling rules](#recruitment-and-scheduling-rules)) |
| Prepare the next shift | Practice scenarios, progress review and study-level reporting | Coach a new assistant and review the lab’s work ([Training mode](#training-mode), [In use](#in-use)) |

## When plans change

| What you hear or see | What to do next |
| --- | --- |
| “I’m the other parent.” | [Check the match](client/public/guides/screens/replies-family.webp). If two visits fit, clarify before linking or sharing details. |
| “None of those times work.” | Review the preferred window, check conflicts and agree on another time. |
| “My child is ill.” | Check whether the family wants to reschedule or cancel. Update the current visit and record the next action. |
| “Call after the holidays.” | Defer the open invitation. On the [due list](client/public/guides/screens/deferred.webp), recheck eligibility and contact preferences before calling. |
| “Please take us off the list.” | Follow the lab’s withdrawal procedure and record **No More Contact** for a request to stop all contact. |
| A former recruiter still owns a conversation | Ask an admin, PI or lab manager to reassign it. Review the thread and note the next step. |
| Another lab is already working with the family | Check the lock and coordinate before making another invitation. |
| A message bounces or sending is uncertain | Check the address for a bounce. For an uncertain send, check Sent mail before retrying. |

A new reply after resolution creates a **Follow-up after resolved** item.
[See the communication examples](https://naiqixiao.github.io/DRDB/#c-harder).

## One system, different responsibilities

- **Research assistants** check eligibility, contact preferences and outstanding replies.
- **Experimenters** review the visit time, child, room and study assignment before a session.
- **Study coordinators** review invitations, cancellations and overdue follow-ups.
- **Lab managers** coordinate staffing, rooms, inbox coverage and [training progress](#review-training-progress).
- **PIs** review recruitment patterns, participation and team practices when planning a study.
- **Multi-lab coordinators** check study exclusions and family locks across a shared pool.

<a id="lab-control"></a>

## What remains under your lab’s control?

Graduate students and postdocs can create, duplicate and edit studies in their own lab, including
changing study status. They can add or remove experimenters from either the study
or personnel screen when both records belong to their lab. Only PIs, lab managers and Admins can delete studies.

Graduate students and postdocs can also invite, edit, activate, deactivate and
retire RAs and undergraduates in their own lab. They can manage those members’
history and change roles between RA and Undergrad. Other roles and transfers
require a lab leader or system Admin.

PIs and lab managers can manage their own lab’s personnel, role history,
studies, experimenter assignments, rooms, email templates, automation and
Google account. DRDB checks the signed-in person's current lab and role on
the server. Use **Personnel → Add Member** to invite a team member. Ask a system
Admin to handle accounts that hold or previously held the Admin role, lab
transfers, new labs and system-wide settings. Only designated migration
administrators can import or export the entire system.

| Decision | What to review before using real records |
| --- | --- |
| Hosting and access | Choose where the database runs with your institution. Assign roles and study access, and review them when staff change. |
| External services | [Connect each lab’s Google account](#google-workspace-setup) for Gmail, Calendar and Forms. [Reply tracking](#family-reply-tracking-pilot) keeps identifiers, links and queue history. Preview retrieves the body from Gmail on demand. |
| AI processing | Review the [optional AI settings](#optional-ai-assistants), the provider and what data may leave the installation. Obtain the required approvals before allowing real data. |
| Training | Use fictional families and simulated visits. Supervisors can see progress. The optional live exercise uses a verified inbox. |
| Local responsibilities | Agree on ethics review, access, retention and deletion procedures. Assign someone to [back up the installation](#upgrades-and-database-safety) and test restoration. |

## Following one family

A family registers at a community event with a four-month-old and a three-year-old.
Both children are entered under one family and linked as siblings.

At six months the infant appears in Lab A’s eligible list. The shuffled order
reduces position bias. The assistant checks whether another researcher is
working with the family and whether a sibling could join another study.
Lab A books Thursday’s visit and the family is locked to that lab.

Two nights before the appointment, the parent asks to change days. The
[covering assistant](#a-visit-changes-during-a-shift) confirms Friday at
11, updates the original booking and leaves a note for the experimenter.

After the visit the session is marked complete and the family is released. At
twelve months the infant is eligible for Lab B’s study but excluded from Lab C’s,
because she has already completed a related paradigm.

Circumstances change between studies too. If the family moves, welcomes a new
baby or asks for online-only invitations, the team updates the same record:
contact details are confirmed with the parent, **Online studies only** pauses
in-person invitations for every child, and **Add Child** brings the new sibling
under the same family while each child keeps their own age and participation
history. The next invitation starts from that record, not from memory.

[<img src="site/assets/screenshots/eligible-1280.webp" width="760" alt="Eligible participants list for a study, in shuffled order">](site/assets/screenshots/eligible.webp)

*Choosing a study applies its age window and rules; eligible infants are shown
in shuffled order. Fictional demo data.*

[Follow the visit on the website](https://naiqixiao.github.io/DRDB/#practice).

## Training mode

You can practise moving a visit before working with real families. Select **Enter
training** in the top bar, then **Start training**: each trainee gets a private
workspace — fictional families, a snapshot of the lab’s active study rules and
experimenter names, one practice room — kept out of statistics, production
appointments and automated reminders, and never reading a production calendar.

Choose **Reschedule a visit**. Open **Study appointments → Family
Communication** and [preview the simulated request](client/public/guides/screens/preview.webp).
Check the booking number. If you acknowledge the request first, choose
**Claim & reply** and send with **Keep in progress**. Open the existing
appointment and use **Practice calendar** to check for a free hour.
Save the new time, experimenter and note. Verify the original hour is free,
confirm the new time in a practice reply and **Resolve**. Use **Show hint**
if you lose your place. Try **Practice again** to repeat the scenario.

Fifteen scenarios — families and their records, scheduling, contact decisions and visit outcomes —
run inside DRDB with no Google account; only the actions they need are
simulated. The optional offer exercise sends a real time-offer form to an
inbox the trainee verifies first. **Pause** saves an attempt mid-scenario,
**Resume training** continues it, **End training** removes the workspace.
Training is for authorized lab members and grants no production permissions.
Open **Training guide** in a separate tab as you work. The
[website](https://naiqixiao.github.io/DRDB/#training) shows the same
rescheduling challenge. Practice-inbox setup, recovery and legacy practice data
live under [Running a lab installation](#running-a-lab-installation).

### Review training progress

Admins, PIs and lab managers open **Settings → Training progress → View
progress** for their own lab: filter by completion status, search by name, and
select **View** for exercises, timestamps and earlier attempts. The report
shows names, attempts, dates and completed exercises — never the trainee’s
drafts or notes — so it records activity, not readiness. Use the unfinished
scenario to ask “Which step would be useful to walk through together?”
Check the last completion date too. A member can finish all the scenarios
and later start another attempt. When training ends, resets or
expires, DRDB keeps a separate **TrainingResult** summary (lab, personnel,
session and timestamps; no practice content or inbox address).

---

## Why DRDB exists

Before a single trial is run, someone must find families who meet the inclusion
criteria, confirm they have not already completed a related study, contact them
without overwhelming them, book a room and an experimenter, remind them to come,
and record what happened. In most labs this work is carried by spreadsheets,
shared drives, inboxes, and the memory of a lab coordinator. Its failures are
rarely reported, but they shape the data:

- **Who is eligible?** Age windows close, and families who have already done a
  related paradigm are no longer naïve. Children found ineligible after testing
  cost statistical power ([Frank et al., 2017](#references)).
- **Who contacts whom?** When several labs share one pool, one lab's call is
  another lab's problem ([Peeler et al., 2021](#references)). Over-contacted
  volunteers stop responding ([Hurwitz et al., 2017](#references)), and the order
  of rows in a shared spreadsheet quietly decides who gets invited at all.
- **Who can see what?** Records on a lab machine cannot be reached from home;
  records shared with everyone are too open for participant data.
- **Who does the work?** New assistants arrive every term, and procedural fidelity
  depends on onboarding ([Byers-Heinlein et al., 2020](#references)).
- **Who shares the space?** A missed infant visit can mean a lost participant if
  the child ages out before the session is rebooked.
- **Who is in the pool?** Samples still over-represent easily contacted families
  ([Nielsen et al., 2017](#references)), and how a lab recruits is a
  methodological choice ([Sugden & Moulson, 2015](#references)).

Developmental research is the hardest version of each problem. Eligibility windows
are often only weeks wide, so the list of who can be invited changes daily. One
family can hold several children, each with their own history and rules. Families
come from the community rather than a course-credit pool, so their goodwill has
to survive years of invitations. Whatever manages this has to be right every day.

The same problems appear in any lab with a standing pool: a cognitive-aging lab
re-inviting older adults each year, or EEG and imaging groups sharing one
registry. Subject-pool systems manage course-credit participants, and REDCap or
Qualtrics manage data capture. DRDB manages the pool and the operations around it.

Developmental research also depends on families in the community choosing to
give their time, sometimes over many years. A family may be eager to participate
and still be unable to travel to campus; if the lab keeps offering in-person
appointments, the researchers may never hear from them again. Everyday
decisions inside the lab shape who gets invited, who is included in the sample
and what a child experiences. Four sources of variation affect that
relationship, and each can influence who ultimately takes part.

## Four design decisions

*What needs to stay consistent when the circumstances change?* Some changes call
for a new way to run a study. Others call for a correction to one record or a
conversation with one family. Each source of variation led to a different
decision about how DRDB should work:

| Source of variation | The decision | What DRDB does | Where to see it |
|---|---|---|---|
| **1 · Research conditions** — the lab changes where studies happen | Keep the same eligibility checks | One participation history feeds eligibility for online and in-lab studies; time zones and Zoom links for video; room calendars for visits. | [Principle 1](#principle-1-research-conditions) |
| **2 · Family records** — a family grows or its preferences change | Base each invitation on current information | Contact details and preferences stay with the family; age and prior participation are checked for each child. | [Principle 2](#principle-2-family-records), [Following one family](#following-one-family) |
| **3 · Appointment changes** — a child gets sick or a parent becomes unavailable | Keep the family and the team working from the same plan | Update the existing appointment, record what the family requested, and set a follow-up date when appropriate. | [Principle 3](#principle-3-appointment-changes), [A visit changes during a shift](#a-visit-changes-during-a-shift) |
| **4 · Researcher turnover and shared resources** — students graduate; labs share families and rooms | Keep teams coordinated as people change | Contact history, family locks and room availability before acting; a practice space and progress review for new researchers. | [Principle 4](#principle-4-researcher-turnover-and-shared-resources), [Training mode](#training-mode) |

The decisions also set boundaries. The lab controls access to its records. DRDB
applies study rules and schedules reminders, while researchers decide whether an
invitation is appropriate and how to respond to a family. Before entering live
records, agree hosting, access, ethics review, retention and deletion with your
institution — see [What remains under your lab’s control?](#lab-control),
[Running a lab installation](#running-a-lab-installation) and
[Google Workspace setup](#google-workspace-setup).

## How it works

The four design decisions appear in daily work as four practices. Each pairs a
change outside the lab with the mechanism that keeps the research practice
constant.

### Principle 1: Research conditions

When the lab changes where studies happen, the format changes and the
eligibility checks should not.

- **Study editor → Core Identity:** set **Study Type** (for example **Online**, or
  an in-lab type such as **Behavioural** or **EyeTracking**) and choose a
  **Testing Room**. Online studies need a room record too.
- **Video links:** enter the experimenter’s **Personal Zoom Link** in their
  profile, or a **Default Zoom Link** in Settings. Check the appointment details and
  preview the family’s email before sending — especially for appointments booked
  before a format change.
- **Study editor → Participation Requirements:** add groups and choose **ANY (OR)**
  (at least one), **ALL (AND)** (all) or **NONE (NOT)** (none); a child must satisfy
  every group. Use **NONE (NOT)** when the protocol excludes any child with an
  appointment for the earlier task, even an incomplete one — and include the online
  and in-lab records separately if the lab keeps separate records for the formats.
- The same participation history feeds eligibility for both formats, so a child
  who saw the stimuli online is still not naïve in the lab.

### Principle 2: Family records

When a family grows or its preferences change, the record is updated and the
next invitation is checked again.

- Confirm caregiver names, email, phone and postal code with the parent in
  **Edit family information**.
- Select **Online studies only** when the family cannot travel; it applies to
  every child until the team clears it. Use **Add Child** for a new sibling —
  each child keeps their own age and participation history.
- Before inviting, re-check: when the new baby turns six and the family can
  travel again, the assistant clears the online-only flag, reviews recent
  contact, checks the study window, and sees whether a sibling could take part
  on the same trip.

### Principle 3: Appointment changes

When plans change, the current appointment is updated rather than duplicated.
The full walkthrough is [above](#a-visit-changes-during-a-shift):

- A request to move a visit arrives in the reply queue with an owner, not in a
  personal inbox.
- If the family needs options, **Offer times** checks up to three alternatives
  against the room calendar. Tentative entries show the options while the offer
  is open, and the family’s response books nothing until staff confirm the
  chosen time on the original booking.
- The original appointment is edited — booking number checked, new time and
  experimenter set, a note left for whoever comes next — and the answer goes
  back in the same thread with an outcome recorded.
- “Call us after the holidays” becomes a dated **Defer follow-up**. When it is
  due, **Revisit families → Deferred follow-ups** brings the invitation back
  with eligibility and preferences re-checked. See
  [Recruitment and scheduling rules](#recruitment-and-scheduling-rules).

### Principle 4: Researcher turnover and shared resources

When the lab’s people and rooms are shared, coordination stays in the system.

- New assistants rehearse the same decisions — reading simulated replies,
  updating practice bookings, checking rooms — in a private
  [training](#training-mode) workspace before contacting families, and a
  supervisor reviews progress.
- Studies with overlapping age windows can reach the same child. DRDB shows
  contact history and family locks before an invitation, and checks the room
  calendar before offered times.
- When a colleague leaves, an admin, PI or lab manager reassigns their open
  replies; retired personnel stay in the record so earlier decisions remain
  legible.

The routine is automated and judgment stays human. Reminders, calendar
invitations and closing out past sessions run on schedule; deciding whom to
invite and how to answer a family stays with the researcher.

### Lab courtesy, written into software

| How a lab teaches it | What DRDB does |
|---|---|
| Record every call so nobody calls back with the same information. | A conversation log on each family, plus a warning and disabled booking when the family is open in another eligible list. |
| Make the most of a family's time. | Additional eligible studies and eligible siblings are highlighted while booking. |
| Follow up in a timely manner. | Every contact sets a next-contact date that feeds a follow-up queue. |
| Do not contact a family again for a study they completed. | Completion status feeds prerequisite and exclusion rules at booking time. |
| Respect a family's wish to stop being contacted. | A **No More Contact** flag that holds across every lab sharing the pool. |
| Use the email wording approved in the ethics protocol. | Per-study email templates, proofread before sending. |
| Block the times you are unavailable. | Experimenter calendars are linked; invitations go to the family and the experimenters. |
| Mark people inactive when they leave. | Retired personnel leave active lists but stay in the history. |

### Recruitment and scheduling rules

- **Locking:** a family scheduled for a study is locked to that lab, preventing
  double-booking across labs.
- **Auto-release:** families are released when their confirmed appointment has
  passed and is marked completed, or when a tentative schedule has had no update
  for two weeks (it is then auto-rejected).
- **Completion:** schedules move to **Completed** automatically based on
  appointment time and confirmation status.
- **Deferred follow-ups:** a family that asks to be contacted later gets a
  follow-up date and a note on their still-open invitation. Deferring sends
  nothing; when the date arrives, the researcher who last updated the
  invitation (or the lab account, if they have left) receives a daily staff
  reminder, and booking or closing the invitation clears the deferral. Once an
  invitation has closed without a visit, **Revisit families** re-checks each
  child's current eligibility before anyone is invited back — an older list is
  not a current answer.
- **Pausing is not stopping:** a requested pause keeps the family in the pool.
  A **No More Contact** request is different — it holds across every lab
  drawing on the shared pool.
- **Online studies only:** families flagged this way are excluded from recruitment
  for every study type except **Online**. See
  [participation availability](#family-participation-availability).

### How a new assistant starts

1. An admin or lab manager adds them to the lab and gives them a role.
2. They are assigned to a study as an experimenter.
3. Their welcome email explains how to sign in and select **Enter training** to practise at their own pace.
4. They review difficult cases with a supervisor before returning to working mode and contacting families.

The full walkthrough is in the founding lab's
[training materials](https://mcmaster-baby-lab.github.io/handbook/DRDB):
[recruitment](https://mcmaster-baby-lab.github.io/handbook/DRDB/recruitment) ·
[family information](https://mcmaster-baby-lab.github.io/handbook/DRDB/DRDBFamily) ·
[researchers](https://mcmaster-baby-lab.github.io/handbook/DRDB/personnel) ·
[studies](https://mcmaster-baby-lab.github.io/handbook/DRDB/studies) ·
[lab setup](https://mcmaster-baby-lab.github.io/handbook/DRDB/DRDBLab) ·
[FAQs](https://mcmaster-baby-lab.github.io/handbook/DRDB/FAQs). Other labs are
expected to adapt them.

## History

The repository was created on 29 March 2020, about two weeks after Ontario
declared a pandemic emergency. Participant records lived on lab computers nobody
could reach, so the first version was a web database a dispersed team could share.
Each later feature answered a change outside the lab:

| Outside change | What DRDB added |
|---|---|
| Pandemic lockdown (2020) | Web-based shared database; real-time updates so remote users don't collide (2021). |
| Testing moves online (2020–21; [Sheskin et al., 2020](#references)) | Zoom links for online studies; time-zone support. |
| Remote, shifting workforce (2020–21) | Training mode with practice families; phone scripts stored per study. |
| Return to the lab (2022–23) | Testing-room management, multi-lab features, lab locking and auto-release. |
| Families communicate differently (2021–26) | Next-contact dates, follow-up prompts, filters for phone-only families. |
| Staff turnover (2026) | Retired experimenters kept in the record, personnel history, workload analytics, weekly activity report. |
| Labs beyond the founders (2026) | First-run setup wizard (v3), Docker deployment, per-lab email branding. |
| Campus logistics (2026) | Shared seven-day parking board across labs. |
| AI and privacy expectations (2025–26) | Optional AI drafting that can run on a local model, restricted to training data by default. |

### How the work has shaped DRDB

A promise to call later has to survive a change of staff. Four recent
examples, each checked against the repository; the situations are illustrative,
not measured outcomes.

- **A promise to call later.** “Could you call us after the holidays?”
  **Deferred follow-ups** arrived in v3.3.0: the promise gets a date and a
  place in the next shift’s work, and the due list returns with eligibility
  and preferences rechecked before anyone calls.
- **A room in demand.** A sibling’s swim lesson already fills the hour the
  family wants. DRDB checks alternatives against the room calendar and reviews
  the response before it becomes a booking.
- **A shared inbox.** “Is 10:00 still okay?” The person covering needs the
  agreed time without reading the whole thread. Reply tracking (pilot) gives
  each conversation an owner and outcome, and staff can preview reminders with
  fictional examples.
- **A first research appointment.** A message arrives from a family who has
  never visited. The new assistant practises with simulated messages and shows
  the supervisor the unfinished exercise.

See the [researcher changelog](CHANGELOG.md) for availability and
[workflow examples](https://naiqixiao.github.io/DRDB/#shaped) for context; ask
your administrator which version your lab runs.

[Report a workflow gap](https://github.com/naiqixiao/DRDB/issues) using a
fictional example without participant information.

## In use

At the founding lab (as of 2026): **13,310** families and **15,295** children in
the database, **2,600+** families who have visited for a study, and about **39**
visits a month on average since 2021. DRDB runs at **10+** universities.
These figures describe use. They do not measure changes in recruitment or staff workload.

---

## Key technical points

**DRDB depends on Google Workspace for communication.** Email, calendars, and
time-slot offers all go through each lab's own Google account, connected with
OAuth. Everything else (families, eligibility, scheduling records, statistics)
works without it, so you can evaluate DRDB before connecting Google.

| Google API | What DRDB uses it for |
|---|---|
| **Gmail** | Sends confirmation, reminder, follow-up and account emails from the lab's own address; organizes them with Gmail labels; optionally reads parent replies and bounces for [reply tracking](#family-reply-tracking-pilot). |
| **Google Calendar** | Creates appointment events and invites the family and experimenters; each testing room can have its own calendar. |
| **Google Forms** | Builds a short form so a family can pick from offered appointment times; DRDB polls the responses. |

Things to know before relying on it:

- Each lab connects its own Google account. Tokens are stored per lab on the
  server (`server/api/google/labs/lab{id}/token.json`), and one OAuth client
  (`credentials.json`) serves the whole installation.
- The OAuth client must be a **Web application** whose redirect URI matches the
  site's public address. An OAuth app left in Google's *Testing* mode only
  accepts listed test users, and its refresh tokens expire after 7 days, so
  publish it (or use an *Internal* Workspace app) for real use.
- Labs that connected before a feature added a new scope (for example Forms)
  must reconnect Google in **Settings**.
- Messages go through the lab's Gmail account, so they appear in its Sent folder
  and replies come back to the lab's inbox.

**Other highlights**

- **Self-hosted.** Docker Compose runs the web app, API and MariaDB together. The
  database lives in a named volume that survives upgrades.
- **Rules run on the server.** Locking, auto-release, eligibility, and reminders
  are enforced by the API and by [scheduled jobs](#scheduled-jobs), not by the
  browser.
- **Optional, local-first AI.** Email polishing and family participation summaries
  are off by default, always need a human to accept the result, and can run on an
  OpenAI-compatible model on the lab's own hardware.
- **Portable.** Encrypted whole-system export and import moves the database,
  uploads, and Google credentials between deployments.
- **Practical tools.** Duplicate detection and merge, Excel/CSV import, per-lab
  email branding and time zones, Zoom links, a shared parking board, Swagger API
  docs at `/api-docs`, and a first-run setup wizard.

| Layer | Technology |
|---|---|
| Frontend (`client/`) | Vue 3, Vite, Pinia, Vuetify 3 |
| Backend (`server/`) | Node.js, Express, Sequelize ORM |
| Database | MariaDB (MySQL-compatible) |
| External services | Gmail, Google Calendar and Google Forms APIs |
| Deployment | Docker Compose, or PM2 behind Nginx |

---

## Docker deployment

This guide is for researchers with little experience setting up software. Follow
steps 1–6 to try DRDB on your own Mac or Windows computer. **If your lab already
runs DRDB, ask your lab manager for its address and an account; you do not need
to install it.**

Docker runs the website and its database together. You do not need to install
Node.js, MySQL, or Nginx separately. Keep an internet connection available for
the first download and build. Start with fictional participant records while you
learn the system. To move an existing lab database, use
[full system migration](#full-system-migration) rather than re-entering it.

### 1. Download DRDB

1. Open the [latest stable DRDB release on GitHub](https://github.com/naiqixiao/DRDB/releases/latest).
2. Under **Assets**, click **Source code (zip)**.
3. Extract the ZIP: on Windows, right-click it and choose **Extract All**; on
   Mac, double-click it.
4. Move the extracted folder somewhere easy to find, such as **Documents**. Open
   it and check that you can see `README.md`, `docker-compose.yml`, `client`, and
   `server`. This is the **DRDB folder** used below. Do not work inside the ZIP.

If you use Git, clone the tag shown on the release page, replacing
`<release-tag>` (for example, `v3.4.3`):

```bash
git clone --branch "<release-tag>" --single-branch https://github.com/naiqixiao/DRDB.git
```

### 2. Install Docker Desktop

- **Mac:** Follow the [official Mac installation guide](https://docs.docker.com/desktop/setup/install/mac-install/).
  Under **Apple menu → About This Mac**, check whether your computer has an Apple
  chip (such as M1 or M2) or an Intel processor, and download the matching
  installer. Open the `.dmg`, drag Docker to **Applications**, and open it.
- **Windows:** Follow the [official Windows installation guide](https://docs.docker.com/desktop/setup/install/windows-install/).
  Use the **WSL 2** backend when offered, and complete any WSL update or restart
  it asks for. DRDB uses Linux containers; if Docker is using Windows containers,
  switch to Linux containers.
- **Linux or a university server:** Ask your IT team to install
  [Docker Engine and the Compose plugin](https://docs.docker.com/engine/install/).

Wait until Docker Desktop says its engine is running, and keep it running whenever
you use this local installation. If your university computer blocks installation,
ask IT.

### 3. Open a command window in the DRDB folder

Paste one command at a time and press **Enter**. Copy only the text inside the
code boxes.

**Mac:** Open **Terminal** (search for it with Spotlight). Type `cd ` with a
trailing space, drag the DRDB folder from Finder into Terminal, and press Enter.

**Windows:** Open the DRDB folder in File Explorer, click its address bar, type
`powershell`, and press Enter.

Check that Docker is installed:

```text
docker --version
docker compose version
```

Both should print version numbers. Then check you are in the right folder:

```text
ls
```

You should see `docker-compose.yml`. Run all remaining commands from this folder.

### 4. Create your settings file

The settings file stores passwords and the address of your installation.
**Do this once for a new installation; do not overwrite an existing `.env`.**

On **Mac** (or Linux):

```bash
cp .env.example .env
nano .env
```

Use the arrow keys to move around. When done, press **Control + O**, **Enter** to
save, and **Control + X** to close.

On **Windows**:

```powershell
Copy-Item .env.example .env
notepad .env
```

Save with **File → Save**. The filename must stay `.env`, not `.env.txt`.

Generate independent random database passwords of at least 32 alphanumeric
characters. Inject `JWT_KEY` from your secrets manager into the environment of
the process running Compose. Generate 32 cryptographically random bytes and
encode them as 64 hexadecimal characters. DRDB refuses to start without a
valid key. See the [security rollout guide](SECURITY_ROLLOUT.md).

| Setting | What it does |
|---|---|
| `DB_PASS` | Protects the database account used by DRDB. |
| `DB_ROOT_PASS` | Protects the database administrator account. |
| `JWT_KEY` | Secures DRDB sign-in sessions. |

For a first trial on your own computer, leave these lines as they are:

```env
DB_USER=drdb
FRONTEND_URL=http://localhost:8080
URL=http://localhost:8080
HTTP_PORT=8080
TIMEZONE=America/Toronto
```

Change `TIMEZONE` if your lab is elsewhere (for example `Europe/London`). Leave
the AI features disabled for now. Docker reads the `.env` in the **DRDB folder**,
not `server/.env`. Keep this file private and never upload it to GitHub.

### 5. Start DRDB

With Docker Desktop running:

```text
docker compose up --build -d
```

The first run downloads and builds everything, which may take several minutes.
When the prompt returns, check the services:

```text
docker compose ps
```

`database`, `backend`, and `frontend` should be running, and the database should
be `healthy`. Then open [http://localhost:8080](http://localhost:8080). You
should see the sign-in page. “localhost” means **this computer**; colleagues
cannot reach it from theirs.

The database is created on the first run and stored in a Docker **volume**, so
stopping DRDB does not erase records. Initialization scripts run only when that
volume is first created.

### 6. Sign in for the first time

A new Docker installation includes this administrator account:

- **Email:** `admin@drdb.com`
- **Password:** `password`

Immediately open **Settings → Change Password** and set a strong password. Update
the administrator's details and lab settings before entering participant records
or sharing access.

An imported database uses its existing accounts instead. (A backend started
against an empty database without Docker seeds a different account,
`admin@example.com` / `admin`, and opens a setup wizard.)

### 7. Stop and start DRDB later

To stop DRDB without deleting records, from the DRDB folder run:

```text
docker compose stop
```

To use it again, open Docker Desktop, then run:

```text
docker compose start
```

**Never delete Docker volumes or use Docker Desktop's factory reset to fix a
problem.** They can erase your database. See
[upgrades and database safety](#upgrades-and-database-safety).

### Troubleshooting Docker setup

| What you see | What to try |
|---|---|
| `docker` is not recognized or `command not found` | Finish installing Docker Desktop, then close and reopen Terminal or PowerShell. |
| `Cannot connect to the Docker daemon` | Open Docker Desktop and wait for its engine to start. |
| `no configuration file provided` | You are in the wrong folder. Repeat step 3 and check that `ls` lists `docker-compose.yml`. |
| An error asks you to set `DB_PASS`, `DB_ROOT_PASS`, or `JWT_KEY` | Check database passwords and the secret injection for the Compose process. |
| Port 8080 is already in use | In `.env`, set `HTTP_PORT=8081` and both `FRONTEND_URL` and `URL` to `http://localhost:8081`. Run `docker compose up -d` and open `http://localhost:8081`. |
| Browser cannot connect | Run `docker compose ps`. If services are missing or stopped, run `docker compose up -d`. |
| A service keeps restarting or the database is unhealthy | Run `docker compose logs --tail=50 database backend frontend` and ask IT for help. Remove participant details and secrets before sharing logs. |

Changing the database passwords in `.env` after the first run does not change the
passwords already stored in the database. Ask IT to update both places rather
than deleting the volume.

### Sharing with your lab

For a shared installation, ask IT for an always-on server approved for
participant data, a website address, HTTPS, and regular backups. Set
`FRONTEND_URL` and `URL` to that address in the root `.env`, and register its
Google callback URL. The included Compose file does not configure HTTPS; IT
should place a TLS reverse proxy in front of the frontend, or expose port 8080
only on a private network. Keep a trial on a trusted network until the default
administrator password is changed.

---

## Google Workspace setup

Without these steps DRDB cannot send email, create calendar events, or offer
appointment times. Read [what DRDB uses Google for](#key-technical-points) first.

### 1. Create a Google Cloud project and enable APIs

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a
   project (or select one).
2. Under **APIs & Services → Library**, enable the **Gmail API**, the **Google
   Calendar API**, and the **Google Forms API**.

### 2. Configure the OAuth consent screen

1. Go to **APIs & Services → OAuth consent screen**.
2. Choose **Internal** if every lab account is in your Google Workspace
   organization (no verification needed), or **External** for `@gmail.com`
   accounts.
3. Fill in the app name and support email. DRDB requests these scopes when a lab
   connects:
   - `https://mail.google.com/`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/gmail.compose`
   - `https://www.googleapis.com/auth/gmail.settings.basic`
   - `https://www.googleapis.com/auth/gmail.labels`
   - `https://www.googleapis.com/auth/calendar`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/forms.body`
   - `https://www.googleapis.com/auth/forms.responses.readonly`

> [!WARNING]
> While an External app is in **Testing**, only addresses listed under **Test
> users** can connect (others get `403: access_denied`), and refresh tokens
> expire after 7 days. Publish the app before relying on it.

### 3. Create OAuth credentials

1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Choose **Web application** (not "Desktop app").
3. Under **Authorized redirect URIs**, add `<your DRDB address>/oauth/callback`,
   for example `https://drdb.example.edu/oauth/callback`. For a local Docker
   trial use `http://localhost:8080/oauth/callback`; for Vite development, also
   add `http://localhost:5173/oauth/callback`.
4. Click **Create** and download the JSON file.

### 4. Install the credentials file

Log in as an Admin, open **Settings > System > General**, and install the
JSON file in the **Google credentials** card. The file check probes Google's
token endpoint with an invalid code. It cannot establish that sign-in works
or that the project has the necessary APIs and account permissions.

- On first install, use **Setup Admin**, then connect lab accounts.
- Updating the same client usually preserves connections. Verify each one.
- After replacing a client, use **Setup Admin** again and reconnect every lab
  and any training accounts before resuming Google tasks. Old token files
  may still exist. Verify Gmail and Calendar with test accounts and check
  Forms and Drive if using time offers.

Alternative: rename the file to `credentials.json` and place it at
`server/api/google/general/credentials.json`. For Docker, copy it into the
running backend:

```text
docker compose cp server/api/google/general/credentials.json backend:/app/api/google/general/credentials.json
```

Credentials and tokens are kept in persistent Docker storage. Keep them, and
`.env`, private.

### 5. Connect each lab

1. Sign in to the intended lab as a PI, lab manager or Admin and open **Settings**.
2. Select **Setup Google Account** and sign in with the lab account. Only an
   Admin can connect the separate system account through **Setup Admin**.
3. When the redirect URI is registered, the code returns to DRDB automatically
   and the window closes. Otherwise, copy the code shown and paste it into the
   dialog.
4. The connected address appears next to the button.

| Error | Cause | Fix |
|---|---|---|
| `redirect_uri_mismatch` | The site's `/oauth/callback` address is not registered for the client. | Add the exact URI in the Cloud Console and to `credentials.json`. |
| `403: access_denied` | The app is in Testing and the account is not a test user. | Add the account as a test user, or publish the app. |
| `invalid_client` | `client_id` or `client_secret` is wrong, or the client was deleted. | Download the JSON again. |
| A feature asks you to reconnect Google | The lab connected before that feature's scope was added. | Click the setup button again in **Settings**. |

---

## Running a lab installation

These tasks are for **Admins, PIs, and lab managers**.

### Email appearance and templates

1. **Settings → Lab Email Appearance:** choose a theme (Forest, Ocean, Plum,
   Burgundy, or Slate), optionally upload a PNG/JPEG footer logo (up to 2 MB), and
   click **Save email appearance**.
2. **Study → Communications:** edit study-specific confirmation, reminder, and
   follow-up text, then click **Save All Changes**. Keep placeholders such as
   `${{childName}}` and `${{ZoomLink}}`. Appointment cards with date, time,
   study, location, and child names are added automatically.
3. **Settings → Update Lab Profile:** edit lab-wide closing text and
   transportation instructions. The lab's name, contact email, and location supply
   the shared branding.

**Preview and test.** **Study → Communications** previews the current snippet
(including unsaved edits) and can send a test. **Scheduling dialog → Email →
Preview email** shows the full message before it goes to a parent. **Settings →
Email → Send a test** previews study invitations, and parent and staff reminders, with fictional
records. Test sends use a `[TEST]` subject, go only to the address you enter, and
do not create or update appointments. They need the lab's Google connection.

### Family participation availability

Select **Online studies only** when adding or editing a family that cannot attend
in person. It applies to every child in the family. Recruitment searches exclude
flagged families for every study type except **Online**, and eligible-study
suggestions follow the same rule. In family search, the **Participation
availability** filter finds **In person** families, **Online studies only**
families, or (left blank) all families. Existing families start unflagged.

### Require a password reset across all labs

An active Admin can open **Settings → System → General → Password security**
and select **Force password reset for everyone**. First test **Forgot your password?**
on a controlled account and notify every lab. DRDB sends recovery emails on
request only.

Enter your current password, choose and confirm your new Admin password, and
type `RESET ALL`. Select **Reset all passwords**. The operation invalidates
previous passwords, outstanding recovery credentials and sessions for every
nonretired account, including other Admins. Inactive accounts stay inactive.
The activity log records the Admin ID and affected count.

Sign back in with the new Admin password. Everyone else should enter their
email on the login page, select **Forgot your password?**, sign in with the
newly emailed temporary password and choose a unique replacement. A reset
does not change Google credentials, the database password or the JWT signing key.

### Operations and database settings

Admins can set **Auto-logout after inactivity** under **Settings → System → General → Operations**.
Choose 5, 10, 15 (default), 30, 45, 60 or 120 minutes and select **Save Operations**.
The setting applies to all labs at sign-in or the next activity renewal. No restart is needed.
Two minutes before logout, select **Stay signed in** to keep working or **Sign out** to leave.
Signing out closes the session across tabs. Access tokens last at most 15 minutes.
If the browser is closed or suspended long enough for a token to expire, sign in again.

Admins can also edit parking exclusions, family email tracking and the
separate account retirement threshold under Operations.
Only changed settings are saved, together in one transaction. Each takes
effect immediately and supersedes its environment default. Parking defaults
to `PARKING_EXCLUDED_LABS` (comma-separated names). Retirement defaults to
`PERSONNEL_AUTO_RETIRE_INACTIVE_DAYS` or 180 days. Existing longer periods
are preserved. New thresholds must be 1–3650 days. If settings cannot be read,
parking counts every lab, tracking pauses and automatic retirement skips the run.

**Settings → System → Database** compares the running connection with the next
startup settings. Back up first. Test the intended destination, check that the
database contains the expected DRDB data and administrator account, then save.
A successful test checks connectivity only. Changing host or port requires an
explicit password choice. Saving retests the connection. The running app and
migration tools keep their current settings until restart. Demo servers ignore
overrides and disable these controls.

Protect `server/data/db-settings.json` (Docker uses `/app/data/db-settings.json`).
This owner-only file can contain a plaintext password. **Restore environment
defaults** previews the startup environment. Test and save to remove overrides.
If startup or login fails, stop the backend, move the file to a secure backup
location, verify the deployment environment and restart the backend. An invalid
override file blocks startup to prevent silently switching databases.

### Family reply tracking (pilot)

Researchers can use the queue once their lab is enabled. A lab administrator
coordinates mailbox access. An Admin selects **Family email tracking labs**
under **Settings → System → General → Operations** and saves the changes.
Until saved, the backend uses `FAMILY_EMAIL_TRACKING_LABS` (comma-separated lab IDs). Tracking starts on that date and covers
confirmations, schedule updates, and reminders sent afterwards. Every five
minutes DRDB checks each enabled lab's Gmail mailbox.

- **Study appointments** lists bookings with open parent replies, including the
  latest reply time and status, and shows **Email bounced** until a delivery
  failure is resolved.
- **Family replies** lets staff match unlinked messages, claim replies, open the
  original email and booking, and record the outcome. Admins, PIs, and lab
  managers can assign a reply to a lab member. Delivery failures and automatic
  replies have their own filter.
- If Gmail did not confirm an outgoing email within an hour, the queue lists it.
  Check Sent mail, then choose **Found in Sent mail** or **Not sent** (which lets
  a pending reminder send again).

DRDB stores message identifiers, booking links, and queue history. **Preview** in
the bookings table fetches the latest parent reply from Gmail on demand. DRDB
displays the text without saving the message body or loading images and attachments. Introduction emails and replies that start a new Gmail thread are
handled in the mailbox. In every lab, sending email from DRDB requires the sender
to be a member of that lab; Admins can send for any lab.

### Optional AI assistants

DRDB offers optional AI help with outgoing emails, family reply interpretation
and family participation summaries. Staff review drafting suggestions before sending. Cloud providers (Groq) are limited to training-set or de-identified
families unless `*_ALLOW_REAL_DATA=true` is set after the lab approves the
provider's data-processing terms. See
[AI email personalization](docs/AI_Email_Personalization.rst) and
[AI family participation summary](docs/AI_Family_Participation_Summary.rst).

```env
AI_PROVIDER=local                # lab's OpenAI-compatible server (recommended)
AI_TIMEOUT_MS=15000
LOCAL_LLM_BASE_URL=http://<host>:8080/v1
LOCAL_LLM_MODEL=qwen3.8-flash-next
LOCAL_LLM_ENABLE_THINKING=false

AI_EMAIL_ENABLED=false
AI_EMAIL_ALLOW_REAL_DATA=false
AI_FAMILY_SUMMARY_ENABLED=false
AI_FAMILY_SUMMARY_ALLOW_REAL_DATA=false

EMAIL_OPENINGS_ENABLED=true
AI_OPENING_ENABLED=false
AI_OPENING_SEASONAL_DAYS=30
AI_OPENING_THANKS_DAYS=90
```

**Settings → AI and reminder personalization** lets an active Admin configure
providers, models, timeouts, feature switches and real-data permissions for all labs.
Changes apply immediately on the running server. Overrides persist in
`server/data/ai-settings.json` (Docker uses `/app/data`). API keys are write-only
in the UI and stored in plaintext in this owner-only file. Protect the data volume
and migration backups. Admins can change endpoint URLs directly.
A change of protocol, host or port requires confirmation. Replace or explicitly
disable the existing local key when moving the OpenAI-compatible endpoint.
Both real-data permissions turn off across all labs on a destination change,
including when **Restore server defaults** returns to the startup destination
and its configured key. Path-only edits preserve permissions. Older overrides
that point away from the startup origin require a fresh review of permissions
and re-entry of the local key if its destination changed. Verify the destination
with fictional data and re-enable each approved permission in a separate save.

**Settings → Email → Appearance → Personal openings** controls each lab separately.
Two switches, "Add a short personal opening to reminders" and "Add a short
personal opening to study invitations", turn the lines on or off for each kind
of email; invitations follow the reminders switch until a lab sets their own.
An automated family reminder can include one short line. A study invitation
draft also gets one after the greeting, where staff can edit or delete it
before sending. Only a line still present in the final text counts, ignoring
formatting and whitespace. Removing or rewriting it during polishing or manual
editing leaves history unchanged. If another draft claimed the greeting,
cancel to edit it or explicitly confirm sending the reviewed text again.
History lookup outages do not block delivery. Birthday wishes are limited to one per child per birthday,
first greetings to one per family, and return greetings to one per absence of
at least 180 days. General greetings wait at least 30 days after any opening.
Repeat thanks also require three visits and 90 days between thanks. The two
intervals are configurable. History starts with newly accepted messages and is
separate for each lab and family. The "Send a test" tab shows examples for
reminders and study invitations.

Personal milestones use handwritten text. Optional AI wording for seasonal
reminders uses generic prompts and may be inserted automatically. Set
`AI_OPENING_PROVIDER` to override the email provider, then use **Test opening
provider** for a synthetic example. **Settings → Email → Send a test** shows the full
message without consuming a greeting. To render local-model samples without
sending mail, run `node scripts/previewLocalOpenings.js samples.html` from
`server/` with an unused output filename.

`AI_EMAIL_PROVIDER` or `AI_FAMILY_SUMMARY_PROVIDER` overrides the provider for one
feature. For Ollama or Groq, see `server/.env.example`.

When both `AI_EMAIL_ENABLED` and `AI_EMAIL_ALLOW_REAL_DATA` are true,
**Preview** in Family replies offers a summary and suggested scheduling action.
Local and Ollama providers run automatically on preview. Groq requires an
explicit click per message. The provider receives reply text and booking
status, time and time zone. Common quoted history and contact details are
filtered, but the text may still identify a family. Use an approved provider.
DRDB does not save the summary or apply schedule changes automatically.

### Training Google account setup and recovery

**Admins, PIs and lab managers** can manage their own lab’s dedicated account
under **Settings → Training Google account**. They can connect, test, reconnect
or disconnect the account and review pending cleanup jobs. Trainees can complete
all the exercises without access to the account.

1. In-app practice works after the backend schema upgrade. DRDB synchronizes
   the session model and patches existing Family tables at startup. For an
   existing database, [the optional SQL patch](MySQL/trainingSession_patch.sql)
   can also be applied before restart. Back up the database before upgrading.
2. For optional practice email, create a separate Google account for each lab. Keep it
   separate from personal and production accounts and do not share
   production calendars or folders with it. Enable Gmail, Calendar, Drive and
   Google Forms using the [Google setup instructions](#google-workspace-setup).
   Register the application's HTTPS origin followed by `/oauth/callback`
   for a web OAuth client. Local development can use localhost.
3. In **Settings → Training Google account**, connect the dedicated account,
   grant the requested permissions and test the connection. DRDB checks
   the mailbox identity against configured Google accounts. An expired production token may need reconnection first.
   Keep `server/api/google/labs/training/` private and persistent. For
   multiple workers, share this directory and database. Ten-minute OAuth
   and inbox verification records live in TrainingVerification. They expire
   on access and the maintenance job purges expired rows.
4. Trainees who choose the optional email exercise verify an inbox they control with the code sent
   there. Gmail addresses without an existing tag get per-family plus tags.
   Other mail goes to the verified address. Every live practice subject
   includes a session and family reference such as `[S12 F3]`. Forms need to accept signed-out
   responses. Use a controlled inbox for the initial test.
5. Keep the **Training maintenance** scheduled job enabled. It checks offers,
   releases expired holds, expires inactive sessions and retries incomplete
   cleanup every ten minutes. Offers last 48 hours. Inactivity defaults to
   seven days. Set `TRAINING_INACTIVITY_DAYS` to a whole number from 1 to 365
   to change it. In **Settings → Training Google account**, check pending
   cleanup jobs and refresh their status. Reconnect the original account
   if access expired. Move unrelated files out of the practice folder or
   resolve duplicate names before the next retry. Disconnect only after
   all linked sessions and jobs are finished.

Session workspaces live in the TrainingSession table, outside the operational
family and scheduling tables. Closed rows retain lifecycle metadata with
the owner, trainee email and workspace cleared. While cleanup is pending,
the row also keeps the original training account identity, registered resource
IDs or pending names, and retry details.

Recovery details for trainees: if setup fails, DRDB releases the attempt
immediately and queues any partial Google resources for cleanup; an operation in
progress must finish or its lease expire. Already delivered messages remain in
the sender's and recipient's mailboxes, and paused sessions may still receive
form responses.

### Upgrading legacy practice data

After backing up and applying the schema upgrade, run the
[read-only inventory](MySQL/training_legacy_audit.sql) before and after one
maintenance cycle. The job closes version 1 attempts and releases their
owners. People can also end an obsolete attempt directly, including after
a lab change. A running operation may take up to ten minutes to release its
lease. Check any remaining bound version 1 sessions in the job logs.

Retain marked families and their linked records in place for historical
references. The working family filters exclude both markers. Never clear the
flags to reuse practice families, or bulk-delete by name. Reconcile unexpected
counts against the backup before any separate archival or deletion. New demo
seeds and training attempts create no shared practice families. Earlier five-
and six-exercise checklists retain their original completion rules, and both
delivery routes count toward the same scenario list; a limited session without
an eligible study cannot earn completion. New sessions in a lab without one use
fictional practice studies, kept inside the trainee's workspace. A lab with exactly one eligible study
receives a fictional second study so sibling scheduling stays practisable.

Run the regression suites with `cd server && npm test -- --runInBand training`
and `cd client && node --test tests/practice*.test.js` from the repository root.

The calendar, reminder and RTU HTTP routes
require a signed-in user. Update any external callers that previously relied
on unauthenticated requests. The internal scheduler calls the services directly.

### Upgrades and database safety

MariaDB data lives in the named volume `drdb_database`, separate from the
application images. Update the application without touching the database
service:

```bash
docker compose build frontend backend
docker compose up -d --no-deps frontend backend
```

Do not use `docker compose pull` as the routine upgrade: it can also pull a newer
MariaDB image, and a database-engine upgrade can migrate system tables or storage
formats. Treat MariaDB version changes as separate, backup-first maintenance.

Do **not** run `docker compose down -v`, `docker volume rm drdb_database`, or
`docker system prune --volumes` unless you intend to delete the database.
`docker compose down` without `-v` is safe.

**Back up before every upgrade.** These commands are for Mac/Linux shells (or
Windows WSL/Git Bash); ask IT to handle backups if you use PowerShell. Replace
`YYYY-MM-DD`, confirm the backup restores, and copy it to approved secure storage
on another computer. A dump does not include uploads or Google credentials; use
[full system migration](#full-system-migration) for those.

```bash
docker compose exec -T database sh -c 'exec mariadb-dump --single-transaction -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' > drdb-backup-YYYY-MM-DD.sql
```

To restore into a deliberately empty database volume:

```bash
docker compose exec -T database sh -c 'exec mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' < drdb-backup-YYYY-MM-DD.sql
```

**Activity logs.** Activity CSV logs used by weekly reports are stored in the
named volume `drdb_activity_logs` (prefixed with `COMPOSE_PROJECT_NAME` if you
set one), mounted at `/app/api/logs`. They survive rebuilds but are not part of
the migration export, so back them up separately when changing hosts.

<details>
<summary>One-time upgrade for installations created before the activity-log volume</summary>

Preserve the existing container's logs before recreating it:

```bash
docker compose stop backend
mkdir drdb-activity-logs-backup
docker compose cp backend:/app/api/logs/. ./drdb-activity-logs-backup/
```

Confirm the copy contains the expected lab folders and CSV files. If Docker
reports that `/app/api/logs` does not exist, there are no logs to preserve; skip
the restore command below. Resolve any other copy error before continuing.

```bash
docker compose build backend
docker compose up --no-start --no-deps backend
docker compose cp ./drdb-activity-logs-backup/. backend:/app/api/logs/
docker compose start backend
```

Keep the backup in approved secure storage; activity logs can contain names and
email addresses. If the old container has already been removed, its logs can
only come from a prior backup.

</details>

### Full system migration

Only active Admins granted migration access by the deployment can use
**Settings → System Migration**. Configure the server-side migration key,
super-admin IDs and alert webhook using the [security rollout guide](SECURITY_ROLLOUT.md).
Archives include participant data and password hashes. Google OAuth files
and local AI and database configuration stay on their respective servers.
Use the source migration key from secure storage for import.

Database connection settings stay local to each deployment. Export excludes
`data/db-settings.json`, and import preserves the destination's running and
saved connection settings. Check for pending changes before importing.
The import writes to the running database. Restarting still applies any
pending destination change.

Importing replaces the current system. It requires typing `REPLACE THIS SYSTEM`,
puts DRDB in maintenance mode, and saves a pre-import backup in the backend's
persistent `app_data/migration-backups` directory. The destination migration key encrypts this backup. Backups are
deleted after 14 days, except the newest, which is always kept. Afterwards, sign in with an
account from the imported system. Google may ask labs to reconnect if the public
address changed. The backend image includes the MariaDB client this feature
needs; rebuild the backend after upgrading to a release that contains it.

#### Undo an import, or recover from a failed one

If an import fails partway, DRDB pauses: nobody can sign in and no scheduled
jobs or reminder emails run. Restarting does not end the pause. It ends when a
restore finishes.

The steps below work even when nobody can sign in. Run them on the server, as the user that
runs DRDB. They need the `MIGRATION_KEY` that was set when the backup was made.

1. Stop DRDB so nothing writes to the database. For Docker, run
   `docker compose stop backend`. With PM2, stop the app.
2. List the backups, newest first.
   * Docker: `docker compose run --rm backend node scripts/restore-backup.js`
   * Without Docker, from `server/`: `node scripts/restore-backup.js`
3. Run the same command with the backup's name at the end. It checks that the
   backup is intact and asks you to type `RESTORE THIS BACKUP` before changing
   anything. It also saves the current state as a new backup. If that fails
   because the database is damaged, add `--skip-backup`.
4. Start DRDB again and sign in with an account from before the import.

If you recover another way, such as from your own database backup, delete
`data/migration-backups/recovery-required` before starting DRDB.

Database tables that exist only in the imported system are left in place.
Google sign-ins and local connection settings are not affected.

---

## For developers and maintainers

For documentation changes, use the [researcher walkthrough check](site-src/USABILITY.md) to test the instructions with lab members.

[`CLAUDE.md`](CLAUDE.md) has the full architecture notes (route → controller →
model layout, auth, data model, API route list).

### Running without Docker

| Command | Directory | Description |
|---|---|---|
| `npm start` | `server/` | Backend with nodemon (port 3000) |
| `npm test` | `server/` | Jest tests |
| `npm run dev` | `client/` | Vite dev server (port 5173), proxies `/api` to port 3000 |
| `npm run build` | `client/` | Production build to `client/dist` |

In production the backend runs under PM2 and Nginx serves the built client and
proxies `/api`. Frontend colors, logo, and fonts are covered in
[`client/README.md`](client/README.md).

### Backend environment variables

For a backend run directly with Node, copy `server/.env.example` to `server/.env`.
For Docker, use the root `.env` instead; Compose passes it to the backend. The two
are alternatives, not merged. Process environment variables take precedence.
Defaults are in `server/config/general.js`.

```env
# Inject JWT_KEY from a secrets manager (32 random bytes as 64 hex characters).
DB_NAME=DRDB
DB_USER=root
DB_PASS=your_db_password
DB_HOST=localhost
DB_DIALECT=mariadb
TIMEZONE=America/Toronto
FRONTEND_URL=https://yourdomain.com
URL=https://yourdomain.com
```

`FRONTEND_URL` sets the allowed CORS origins and may list several, comma-separated.
`URL` is the single public address used in account emails. Set both in
production. `TZ` (database connection) and `TIMEZONE` (scheduled jobs) should
match.

### Scheduled jobs

Jobs are defined in [`server/jobs/scheduler.js`](server/jobs/scheduler.js). Time
zone resolves from the lab, then the system setting, then `TIMEZONE`.

| Kind | Jobs |
|---|---|
| Per lab, editable in the app | Family reminders (17:00), experimenter reminders (16:00), completion prompts, auto-rejection prompts, availability-resume prompts |
| Per lab, fixed | Weekly activity report (Mondays 05:00) |
| Pollers | Family email replies (every 5 min), offered time slots (every 10 min) |
| Nightly maintenance | Update child ages, complete past appointments, reset real-time counters, release old families, retire inactive personnel, update study summaries |

### Changing the email layout in code

Delivered emails are rendered on the backend; editing a Vue preview's CSS does not
change them.

| What to change | File |
|---|---|
| Header, footer, fonts, spacing, width, appointment-card markup | [`server/api/utils/emailLayout.js`](server/api/utils/emailLayout.js) (`renderEmail()`) |
| Lab themes and embedded footer logo | [`server/api/services/emailBrandingService.js`](server/api/services/emailBrandingService.js) (`THEMES`, `prepareEmail()`) |
| Confirmation/update card fields and time-zone formatting | [`server/api/services/emailMessageService.js`](server/api/services/emailMessageService.js) |
| Parent reminders and staff schedule tables | [`server/api/utils/reminderTemplates.js`](server/api/utils/reminderTemplates.js) |
| Confirmation greeting shared by composer and preview | [`client/src/assets/JS/emailOpenings.js`](client/src/assets/JS/emailOpenings.js) |
| Account notification text | [`server/api/utils/userTemplates.js`](server/api/utils/userTemplates.js) |

To add a theme, add an entry to `THEMES`:

```js
{ id: "navy", name: "Navy", accent: "#23405c", tint: "#f0f4f8", border: "#d5dfe8" },
```

The renderer uses `#245c54`, `#eef4f1`, and `#d5e2dc` as base accent, tint, and
border, which `prepareEmail()` replaces with the theme's colors. Keep those tokens
(or update the replacement logic), keep styles inline, use presentation tables for
layout, and keep the `<!--drdb-email-logo-->` footer placeholder. After changes,
restart the backend; for Docker run `docker compose up -d --build backend frontend`.

### Database migrations

SQL scripts are in [`MySQL/`](MySQL/). The backend also applies some schema
patches at startup (for example `Family.OnlineStudyOnly` and the reply-tracking
tables). If the database user cannot alter tables, apply the matching script
once, such as `MySQL/migrate_online_study_only.sql` or
`MySQL/migrate_family_email_tracking.sql`.

**Upgrading from V2 to V3.** Take a full backup first; V3 changes the schema
substantially. Follow [`migration_guide_v2_to_v3.md`](migration_guide_v2_to_v3.md):
back up with `mysqldump`, run `databasePatch1.01.sql` and
`migrate_age_groups.sql`, configure `.env`, set up Google OAuth, and build and
deploy the client.

---

## Cite DRDB

If DRDB supports research you publish, please cite the software. A methods paper
is in preparation.

> Xiao, N. (2026). *DRDB: Developmental Research Database* (Version 3.4.3)
> [Computer software]. https://github.com/naiqixiao/DRDB

```bibtex
@software{xiao_drdb_2026,
  author  = {Xiao, Naiqi},
  title   = {{DRDB}: Developmental Research Database},
  year    = {2026},
  version = {3.4.3},
  url     = {https://github.com/naiqixiao/DRDB}
}
```

DRDB is developed at the [McMaster Baby Lab](https://babylab.mcmaster.ca),
McMaster University, where it has run the participant pool since 2020. It is free
software under the [MIT License](LICENSE), with no warranty.

## References

- Byers-Heinlein, K., et al. (2020). Building a collaborative psychological science: Lessons learned from ManyBabies 1. *Canadian Psychology, 61*(4), 349–363. https://doi.org/10.1037/cap0000216
- Frank, M. C., et al. (2017). A collaborative approach to infant research: Promoting reproducibility, best practices, and theory-building. *Infancy, 22*(4), 421–435. https://doi.org/10.1111/infa.12182
- Hurwitz, L. B., Schmitt, K. L., & Olsen, M. K. (2017). Facilitating development research: Suggestions for recruiting and re-recruiting children and families. *Frontiers in Psychology, 8*, 1525. https://doi.org/10.3389/fpsyg.2017.01525
- Nielsen, M., Haun, D., Kärtner, J., & Legare, C. H. (2017). The persistent sampling bias in developmental psychology: A call to action. *Journal of Experimental Child Psychology, 162*, 31–38. https://doi.org/10.1016/j.jecp.2017.04.017
- Peeler, A., et al. (2021). Centralized registry for COVID-19 research recruitment: Design, development, implementation, and preliminary results. *Journal of Clinical and Translational Science, 5*(1), e152. https://doi.org/10.1017/cts.2021.819
- Sheskin, M., et al. (2020). Online developmental science to foster innovation, access, and impact. *Trends in Cognitive Sciences, 24*(9), 675–678. https://doi.org/10.1016/j.tics.2020.06.004
- Sugden, N. A., & Moulson, M. C. (2015). Recruitment strategies should not be randomly selected: Empirically improving recruitment success and diversity in developmental psychology research. *Frontiers in Psychology, 6*, 523. https://doi.org/10.3389/fpsyg.2015.00523


### Maintainer checks

Run `npm test -- --runInBand "settings|invitation|credential"` in `server/`
and `node --test invitationReview.test.js` in `client/`. In a disposable
installation, verify that changing AI destinations clears both permissions
after restart and that replacing the Google client prompts for reconnection.
Keep published release tags immutable. Publish corrections under a new version.
