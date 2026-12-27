# Local demo: time offers and family email tracking

A local DRDB with fictional data and fake Google services, for trying the
Google Forms time offers and family email reply tracking without a Google account.

```bash
cd server && npm run demo:reset   # (re)build the DRDB_DEMO database and scenarios
cd server && npm run demo         # backend on :3000, control panel at /demo/
cd client && npm run dev          # app on :5173
```

Sign in at http://localhost:5173 as `demo.admin@example.org` / `drdb-demo` (Admin, Lab A).
Other Lab A accounts use the same password: `priya.natarajan@`, `jonah.feld@`, `amara.okafor@example.org`.

The control panel at http://localhost:3000/demo/ plays the family's side:
answer an offer form, reply to or bounce a lab email, send an auto-reply, add a
busy entry to a room calendar, make the next Gmail send time out, and run the
offer poll or Gmail reply sync without waiting for the schedule.

## Seeded scenarios (Lab A)

| Family | State |
| --- | --- |
| Noor Haddad | Offer sent and open; the family also asked by email for another day |
| Mateo Alvarez | Family chose a time; staff notified; email reply resolved |
| Keiko Yamada | Family picked "None of these times work" and suggested Saturdays |
| Dana Whitfield | Offer expired unanswered |
| Sanjay Iyer | Offer withdrawn |
| Olga Petrova | No offer yet; a room-calendar block overlaps one likely slot; an unconfirmed send waits for verification |
| Chidi Okonjo, Fiona Gallagher, Tomasz Novak | Email replies: waiting, in progress, new with a follow-up |
| Yara Mensah | Confirmation bounced (delivery failure) |
| Isaac Brennan | Out-of-office auto-reply |
| Lucia Ferreira | Reply from an unknown address, which needs linking to a booking |

`scripts/seed_demo.js` provides the rest of the data (three labs, about 90 families).

## Texting (fake demo only)

The fake demo turns texting on (`SMS_ENABLED=true`, unless `DEMO_SMS=off`) and
removes any `TWILIO_*` variables, so texts go to the in-memory fake in
`fakeTwilio.js` instead of Twilio. `seedTexts.js` (run at the end of
`demo:reset`) gives Labs A and B numbers (`+14165550100` and `+14165550200`),
adds an enrollment coverage rule for the two labs, and gives about six
families with confirmed future visits cell numbers — one prefers Text, one
has texts disabled, one number is shared by two families, and one number has
already opted out. The control panel's Text messages section lists the texts
per phone, lets you text back as a family number to either lab, sends `STOP`
or `START`, makes the next text fail, and runs the text sync. A `STOP` from
either lab blocks the number for every lab. The fake keeps texts in memory
only, so they are cleared when the server restarts. Real-Google mode keeps
texting off.

## WhatsApp (fake demo only)

The fake demo turns WhatsApp on (`WHATSAPP_ENABLED=true`, unless
`DEMO_WHATSAPP=off`) and removes any `WHATSAPP_*` credentials, so messages go
to the in-memory fake Meta in `fakeWhatsApp.js` instead of Meta. The fake has
two business accounts with one number each (Lab A `+14165550100`, Lab B
`+14165550200`), approved named-variable templates for all six booking kinds,
plus one pending and one with-buttons template to show unusable ones.
`seedTexts.js` (run at the end of `demo:reset`) gives each lab a
`WhatsAppSender` and a template choice for every booking kind, and the demo
enrollment coverage rule lists both `sms` and `whatsapp`. The control panel's
WhatsApp messages section lists the messages per phone, lets you write back as
a family number to either lab, sends `STOP`, marks the last message to a phone
delivered or failed, and makes the next send fail, all through the same ingest
and status services the webhook uses. Real-Google mode forces WhatsApp off.

## How it works

- `install.js` sets `DB_NAME=DRDB_DEMO` (real mode uses `DRDB_DEMO_GOOGLE`). Optional database suffixes must follow the mode-specific prefix. The host defaults to localhost and can be set with `DEMO_DB_HOST`. Each restart invalidates demo logins.
  The fake demo runs the process from `demo/runtime/`, so DRDB reads the fake credentials there
  and never the real files in `api/google/`. It also routes every Google OAuth2
  request to `fakeGoogle.js`.
- `fakeGoogle.js` implements the Gmail, Calendar and Forms calls DRDB makes and
  saves its state in `demo/runtime/state.json` (git-ignored).
- `seedFeatures.js` builds the scenarios through DRDB's own services
  (`createOffer`, `withdrawOffer`, `pollAll`, `sendLabEmail`, `syncLab`).
- `seedTexts.js` sets up the texting and WhatsApp senders, template choices,
  coverage rule and family phone numbers for the fake demo through `saveRules`,
  `savePreferences` and `blockNumber`.
- `fakeWhatsApp.js` implements the WhatsApp Cloud API provider in memory:
  two accounts, approved templates for all six booking kinds, sends, and a
  fail-next switch. `install.js` installs it in fake mode and forces WhatsApp
  off in real-Google mode.
- AI features are off in the demo; set `DEMO_KEEP_AI=1` to keep your settings.

## Offer forms and calendar holds

- The form is one page, titled "Choose a study visit time". Families pick a
  time, or choose "None of these times work" and give a date, an earliest start, a latest
  end and a note. DRDB saves those as one line, e.g. "Friday, January 8, 2027, between
  1:00 PM and 4:30 PM. Note: …".
- Each in-person time adds a tentative, transparent event ("Tentative study visit") to the room calendar. Its colour is picked to differ from the calendar's
  own colour. These events never block the room.
- DRDB removes the holds when the family answers, or when the offer is withdrawn,
  replaced or expires, or when the schedule is cancelled or rejected. Holds expire after 48 hours at most. Closed forms move to Drive Trash one calendar month after creation. Enable the Drive API and reconnect Google to grant `drive.file`. If a removal fails, the next
  poll tries again.
- When staff save a schedule as Confirmed while holds remain, DRDB asks whether to remove
  them. The Offer times dialog shows the holds and has a "Remove holds" button once the
  offer is closed.
- In the fake panel, tentative holds are tagged under Room calendars.

## Real Google mode

Uses the real Gmail, Calendar and Forms APIs with a Google account you connect.
It has its own database (`DRDB_DEMO_GOOGLE`) and token folder (`demo/runtime-real/`),
so your real lab tokens in `api/google/labs/` are never read. Only the OAuth client
(`api/google/general/credentials.json`) is copied.

```bash
cd server && npm run demo:google:reset -- --family-email <family inbox> --staff-email <your address>
cd server && npm run demo:google
cd client && npm run dev
```

- `--family-email`: every family gets this address. Use a second account you can
  sign in to, so you can open offer links and reply as the family. Replies must
  come from exactly this address to match their booking.
- `--staff-email`: staff become plus-addresses of it (`you+priya2@...`), which are
  also the logins (password `drdb-demo`). The reset prints them.
- `demo:google` refuses to start if any family or staff address differs from these,
  so nothing is emailed to anyone else.

Then sign in as a Lab A account and connect Google in Settings with the account that
will be the lab mailbox. Within a few seconds the demo gives each Lab A room a
calendar that account can write to. A room already on such a calendar keeps it.
Otherwise the room is linked to the account's calendar named "<room> (DRDB demo)",
which is created if missing. This runs again each time `npm run demo:google` starts,
so after a reset the rooms go back to the same calendars instead of new ones. The
panel at http://localhost:3000/demo/ shows the result, has a "Link or create room
calendars now" button, and runs the offer poll and reply sync on demand. Delete the
"(DRDB demo)" calendars in Google Calendar when you are done testing.

Everything is real: offers create public Google Forms in the connected Drive,
emails and calendar invites are sent, and reminder and report jobs send to the
redirected addresses. If the Google Cloud consent screen is in Testing mode, the
connected account must be listed as a test user.
