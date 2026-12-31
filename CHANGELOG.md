# DRDB changes for research teams

Use this page to check which workflows your team can try. Ask your administrator which version and optional features your lab runs. Dates and versions below refer to the repository, so individual installations may differ.

## [v3.4.3](https://github.com/naiqixiao/DRDB/tree/v3.4.3)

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

[Review changes since v3.4.2](https://github.com/naiqixiao/DRDB/compare/v3.4.2...v3.4.3)

## [v3.4.2](https://github.com/naiqixiao/DRDB/tree/v3.4.2)

#### Study invitations
* Labs can manage personal greetings for invitations separately from reminders. Staff can edit or remove the greeting before sending.
* When another draft has claimed a greeting, staff can review the invitation before sending it again. Polishing or deleting the line no longer records a greeting that was removed.

#### Administration
* Admins can test database connections and save changes for the next server restart. Operations settings cover family reply tracking, parking exclusions and automatic retirement.
* Admins can check and install Google OAuth client files in Settings. After replacing a client, reconnect the admin, lab and training accounts.
* Changing an AI endpoint's protocol, host or port requires confirmation and turns off both real-data permissions. Review existing custom destinations after upgrading and re-enter the local key if needed.

#### Compatibility
* Fixed JSON handling on MariaDB 10.5 and later and corrected demo startup.

[Review changes since v3.4.1](https://github.com/naiqixiao/DRDB/compare/v3.4.1...v3.4.2)

## [v3.4.1](https://github.com/naiqixiao/DRDB/tree/v3.4.1)

#### Training mode
* New attempts include 15 scenarios grouped into family records, recruitment and contact, scheduling, and visit outcomes. Existing attempts keep their original checklist.
* Practise updating contact details, adding and correcting child records, merging duplicates and booking two studies in one visit. The practice calendar shows the experimenter for each study.
* Labs without an eligible active study can practise with fictional studies.

#### Researcher guides
* Open **Guides** to search four illustrated guides and jump directly to 20 sections. **Family replies** and **Offer times** now link to their guides.
* New HTML guides appear in the library when the client is rebuilt.

#### Administration
* Password reset logging uses the account’s lab when available. Logs without a valid lab name go to AutoLogs.

[Review changes since v3.4.0](https://github.com/naiqixiao/DRDB/compare/v3.4.0...v3.4.1)

## [v3.4.0](https://github.com/naiqixiao/DRDB/tree/v3.4.0)

| When this happens | What you can do | Where to start |
| --- | --- | --- |
| A parent replies after the recruiter’s shift | Claim a reply, verify an uncertain booking match and leave an outcome for the next researcher. Tracking is an opt-in pilot for eligible Gmail threads. | [Family reply tracking](README.md#family-reply-tracking-pilot) |
| The family needs several alternatives | Check up to three times against the room calendar and send a form, including in a reply. After the family chooses, recheck availability before confirming. | [Changing a visit](README.md#a-visit-changes-during-a-shift) |
| A new assistant needs to rehearse a difficult exchange | Read simulated replies, update practice bookings and review the checklist with a supervisor. | [Training mode](README.md#training-mode) |
| A reminder sounds out of place after another message | Review the opening and preview family and experimenter reminders with fictional examples before using them. | [Email appearance and templates](README.md#email-appearance-and-templates) |

**Looking up a family before you call.** Follow-up results show each family’s full participation history, and child cards, the timeline and the participation record carry each child’s index letter.

Administrators: see the [upgrade notes](client/public/CHANGELOG.md) before updating. [Review changes since v3.3.0](https://github.com/naiqixiao/DRDB/compare/v3.3.0...v3.4.0)

## [v3.3.0](https://github.com/naiqixiao/DRDB/tree/v3.3.0)

**“Could you call us after the holidays?”** Record a follow-up date and a short note on the open invitation. Staff can return to the due list and recheck eligibility before contacting the family. See [Recruitment and scheduling rules](README.md#recruitment-and-scheduling-rules).

## Share a workflow gap

[Describe the situation](https://github.com/naiqixiao/DRDB/issues) using fictional names and dates. Include what you expected the next researcher to see. Leave out participant information, private messages and screenshots of live records.
