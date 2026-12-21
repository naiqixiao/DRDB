# DRDB: Developmental Research Database

**Research happens in a changing world. Its infrastructure should keep the science constant.**

Behind every behavioral experiment sits an operations layer: a participant pool,
records of who is eligible and who has been contacted, schedules, rooms, and the
people who run sessions. DRDB is a self-hosted, open-source (MIT) system that turns
that coordination from lab etiquette into rules the software enforces.

[Project website](https://naiqixiao.github.io/DRDB/) ·
[Lab handbook](https://mcmaster-baby-lab.github.io/handbook/DRDB) ·
[Install with Docker](#docker-deployment) ·
[Report an issue](https://github.com/naiqixiao/DRDB/issues) ·
[Cite DRDB](#cite-drdb)

## Where to start

| You are… | Read |
|---|---|
| A research assistant or student in a lab that already runs DRDB | Nothing to install. Ask your lab manager for the address and an account, then follow the [lab handbook](https://mcmaster-baby-lab.github.io/handbook/DRDB). |
| A PI or lab manager deciding whether DRDB fits your lab | [Why DRDB exists](#why-drdb-exists), [How it works](#how-it-works) and [Key technical points](#key-technical-points). |
| Setting up DRDB on your own computer or for a lab | [Docker deployment](#docker-deployment), then [Connect Google](#google-workspace-setup). |
| An admin, PI or lab manager running an installation | [Running a lab installation](#running-a-lab-installation). |
| A developer or IT staff member | [For developers and maintainers](#for-developers-and-maintainers) and [`CLAUDE.md`](CLAUDE.md). |

## Contents

- [Why DRDB exists](#why-drdb-exists)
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

## How it works

### Design principles

- **One source of truth.** Every family, child, contact, and appointment lives in
  one place that every authorized person sees in real time.
- **Encode etiquette as rules.** Lab locking, auto-release, next-contact dates,
  and prerequisite and exclusion rules are enforced by the system rather than by
  people remembering them.
- **Automate the routine; keep humans for judgment.** Reminders, calendar
  invitations, and closing out past sessions are automatic. Deciding whom to
  invite stays with researchers.
- **Safe to learn.** Training mode uses practice families that are kept out of
  statistics, production appointments and automated reminders.
- **Privacy by default.** DRDB is self-hosted, and the optional AI drafting can
  run on a local model so participant data never leaves the institution.

### Following one family

A family registers at a community event with a four-month-old and a three-year-old.
Both children are entered under one family and linked as siblings.

When the infant enters the age window for Lab A's study, she appears in a
randomly ordered eligible list, so the chance of being invited does not depend on
when a family registered. If another researcher already has the family open in an
eligible list, DRDB warns the assistant and disables booking. When Lab A books the
visit, the family is locked to Lab A, a calendar invitation goes to the family and
both experimenters, the testing room is reserved, and a reminder with parking
instructions goes out the day before. While booking, DRDB also points out another
study the infant could do in the same visit and one her brother qualifies for.

After the visit the session is marked complete and the family is released. At
twelve months the infant is eligible for Lab B's study but excluded from Lab C's,
because she has already completed a related paradigm.

<p align="center">
  <img src="site/assets/screenshots/eligible-1280.webp" alt="Eligible participants list for a study, in shuffled order" width="720"><br>
  <em>Choosing a study applies its age window and rules; eligible infants are shown in shuffled order. Fictional demo data.</em>
</p>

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
- **Online studies only:** families flagged this way are excluded from recruitment
  for every study type except **Online**. See
  [participation availability](#family-participation-availability).

### How a new assistant starts

1. An admin or lab manager adds them to the lab and gives them a role.
2. They are assigned to a study as an experimenter.
3. Their welcome email explains how to sign in and select **Enter training** to practise at their own pace.
4. They switch to **working mode** and start calling families.

The full walkthrough is in the founding lab's
[training materials](https://mcmaster-baby-lab.github.io/handbook/DRDB):
[recruitment](https://mcmaster-baby-lab.github.io/handbook/DRDB/recruitment) ·
[family information](https://mcmaster-baby-lab.github.io/handbook/DRDB/DRDBFamily) ·
[researchers](https://mcmaster-baby-lab.github.io/handbook/DRDB/personnel) ·
[studies](https://mcmaster-baby-lab.github.io/handbook/DRDB/studies) ·
[lab setup](https://mcmaster-baby-lab.github.io/handbook/DRDB/DRDBLab) ·
[FAQs](https://mcmaster-baby-lab.github.io/handbook/DRDB/FAQs). Other labs are
expected to adapt them.

### Training mode

The [illustrated training guide](client/public/guides/training-mode-guide.html) walks through a family’s request to move a visit. Open **Training guide** while practising, or **How to review progress** in Settings for the [lab lead section](client/public/guides/training-mode-guide.html#progress).

After signing in, select **Enter training** in the top bar, then **Start training**. Use fictional names,
birth dates and notes. Each trainee gets a private practice workspace with a
snapshot of the lab's active study rules and experimenter names. Practice
assignments never invite real staff. The exercises use one practice room
and one-hour appointments in the lab's time zone.

Simulated email and calendar exercises work without a Google account.
With an eligible study, new attempts open at **Study appointments → Family Communication**.
Five fictional families request a time offer, a booking change, a cancellation,
a later follow-up or help after a missed visit. Select **Preview** to read the
message. Use **Claim & reply** to practice answering, and open the linked
appointment or follow-up dialog to make the requested change. An in-app
time offer generates a new parent reply with the chosen hour. Confirm that
hour with an experimenter. Once the schedule is updated, choose **Resolve**.
Find the conversation again under **Family replies → Resolved**.

Open **Practice calendar** from Study appointments, Offer times or the schedule
editor. The seven-day view uses the lab time zone. Blue events are visits,
amber events are tentative holds and gray blocks are room conflicts. The
simulated parent replies immediately, leaving only the selected hour on hold.
Confirmation replaces the hold with a booking. Moving a visit frees its old
hour and cancelling removes the event. Select an event for details or open
the linked booking for the scheduling, rescheduling and cancellation cases.
This view uses the trainee's private records and never reads a production calendar.

Practice replies never leave the trainee's workspace. The new-reply count,
assignments and messages belong to that attempt. Trainers see scenario
completion times only. The optional verified-inbox offer below is separate.

Select a scenario in the guide to open the normal **Family information**,
**Schedule studies** or **Study appointments** screen with private records.
Use the usual search forms, schedule dialogs and follow-up controls. The guide
stays above the screens so you can switch between them while working on a case.
All ten scenarios can be completed in DRDB without email. Only the actions used
by these scenarios are simulated. For example, family merges are unavailable.

- **Families** — check for duplicates, register two siblings and recruit an eligible child.
- **Scheduling** — offer three available times, confirm the family's choice,
  reschedule a booking and coordinate two sibling visits. Cancellation is extra practice.
- **Contact decisions** — distinguish a declined invitation, a temporary pause and withdrawal from all recruitment.
- **Visit outcomes** — close a completed visit with a thank-you draft or record a missed visit and arrange follow-up.

Select **Show hint** for guidance or **Practice again** to repeat one completed
scenario while retaining trainer credit. A lab with one eligible study gets a
fictional second study for sibling scheduling. With no eligible studies,
only registration is available in new sessions.

If **Practice by email instead** appears during the offer exercise, you may
verify an inbox you control before opening **Offer times**. Choose **Email practice offer** and respond there. Other email drafts stay in the workspace. Use
**Check for response** or wait for the scheduled check. You can choose the
in-app workflow regardless of whether email is available.

**Pause** returns to working mode and saves progress. **Resume training**
continues the same exercises. **Reset** replaces all practice data, and
**End training** removes the workspace. Both save progress and release the old session immediately.
The maintenance job removes its calendar and trashes registered forms and
the Drive folder in the background. A Google outage does not block the return
to working mode. Already delivered messages
remain in the sender's and recipient's mailboxes. Paused sessions may still
receive form responses. Training is a learning tool for authorized lab
members. It does not grant or revoke production permissions.

If setup fails, DRDB releases the attempt immediately and queues any partial
Google resources for cleanup. If the workspace cannot load, DRDB checks
session ownership separately. You can continue working when the server
confirms there is no blocking attempt. Otherwise choose **End training** or
retry the connection. An operation in progress must finish or its lease expire.

#### Review training progress

Admins, PIs and lab managers can open **Settings → Training progress → View progress**.
The roster includes all active members of their own lab. Filter by completion
or search by name, then select **View** for individual exercises, timestamps
and earlier attempts. Refresh to see the latest activity.

Both delivery options count toward the same ten scenarios. Earlier five- and
six-exercise checklists retain their original completion rules. A limited
session without an eligible study cannot earn completion. The last completion
remains visible when a trainee starts another attempt.

When training ends, resets or expires, DRDB keeps a separate TrainingResult
summary with the lab and personnel IDs, session ID, training level, study
availability and timestamps. It contains no practice content or inbox address.
Deleting the personnel record deletes its summaries. Sessions already closed
before this feature was installed cannot be reconstructed.

#### Training Google account setup and recovery

**Admins, PIs and lab managers** can manage their own lab’s dedicated account
under **Settings → Training Google account**. They can connect, test, reconnect
or disconnect the account and review pending cleanup jobs. Trainees can complete
all ten exercises without access to the account.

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

#### Upgrading legacy practice data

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
seeds and training attempts create no shared practice families.

Run the regression suites with `cd server && npm test -- --runInBand training`
and `cd client && node --test tests/practice*.test.js` from the repository root.

The calendar, reminder and RTU HTTP routes
require a signed-in user. Update any external callers that previously relied
on unauthenticated requests. The internal scheduler calls the services directly.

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

## In use

At the founding lab (as of 2026): **13,310** families and **15,295** children in
the database, **2,600+** families who have visited for a study, and about **39**
visits a month on average since 2021. DRDB runs at **10+** universities.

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
`<release-tag>` (for example, `v3.3.0`):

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

Replace the text after `=` on these three lines with **three different random
values**, each at least 32 characters, using only letters and numbers. A password
manager can generate and store them.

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
| An error asks you to set `DB_PASS`, `DB_ROOT_PASS`, or `JWT_KEY` | Check that `.env` is saved in the DRDB folder with those values filled in, and is not named `.env.txt`. |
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

Rename the file to `credentials.json` and place it at
`server/api/google/general/credentials.json`. It should have a `"web"` key:

```json
{
  "web": {
    "client_id": "xxxx.apps.googleusercontent.com",
    "project_id": "your-project-id",
    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
    "token_uri": "https://oauth2.googleapis.com/token",
    "client_secret": "GOCSPX-xxxx",
    "redirect_uris": ["https://drdb.example.edu/oauth/callback"]
  }
}
```

For Docker, copy it into the running backend (works in Mac Terminal and Windows
PowerShell):

```text
docker compose cp server/api/google/general/credentials.json backend:/app/api/google/general/credentials.json
```

Credentials and tokens are kept in persistent Docker storage. Keep them, and
`.env`, private.

### 5. Connect each lab

1. Sign in to DRDB as an **Admin** and open **Settings**.
2. Click **Setup Google Account** (lab email) or **Setup Admin Account** (admin
   email), and sign in with the intended Google account.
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
Reminder Email Tests** previews parent and staff reminders with fictional
records. Test sends use a `[TEST]` subject, go only to the address you enter, and
do not create or update appointments. They need the lab's Google connection.

### Family participation availability

Select **Online studies only** when adding or editing a family that cannot attend
in person. It applies to every child in the family. Recruitment searches exclude
flagged families for every study type except **Online**, and eligible-study
suggestions follow the same rule. In family search, the **Participation
availability** filter finds **In person** families, **Online studies only**
families, or (left blank) all families. Existing families start unflagged.

### Family reply tracking (pilot)

Set `FAMILY_EMAIL_TRACKING_LABS` to a lab's numeric ID (or a comma-separated
list) and restart the backend. Tracking starts on that date and covers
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
and family participation summaries. Nothing changes until a person accepts the
suggestion. Cloud providers (Groq) are limited to training-set or de-identified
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
```

`AI_EMAIL_PROVIDER` or `AI_FAMILY_SUMMARY_PROVIDER` overrides the provider for one
feature. For Ollama or Groq, see `server/.env.example`.

When both `AI_EMAIL_ENABLED` and `AI_EMAIL_ALLOW_REAL_DATA` are true,
**Preview** in Family replies offers a summary and suggested scheduling action.
Local and Ollama providers run automatically on preview. Groq requires an
explicit click per message. The provider receives reply text and booking
status, time and time zone. Common quoted history and contact details are
filtered, but the text may still identify a family. Use an approved provider.
DRDB does not save the summary or apply schedule changes automatically.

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

An active **Admin** can open **Settings → System Migration** to export an
encrypted `.drdb-migration` archive or import one into a new deployment. The
archive contains the full database, branding uploads, and Google OAuth
credentials and tokens, so it holds participant data and secrets: store the
archive and its passphrase separately in approved secure storage.

Importing replaces the current system. It requires typing `REPLACE THIS SYSTEM`,
puts DRDB in maintenance mode, and saves a pre-import backup in the backend's
persistent `app_data/migration-backups` directory. Afterwards, sign in with an
account from the imported system. Google may ask labs to reconnect if the public
address changed. The backend image includes the MariaDB client this feature
needs; rebuild the backend after upgrading to a release that contains it.

---

## For developers and maintainers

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
JWT_KEY=your_jwt_secret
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

> Xiao, N. (2026). *DRDB: Developmental Research Database* (Version 3.3.0)
> [Computer software]. https://github.com/naiqixiao/DRDB

```bibtex
@software{xiao_drdb_2026,
  author  = {Xiao, Naiqi},
  title   = {{DRDB}: Developmental Research Database},
  year    = {2026},
  version = {3.3.0},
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
