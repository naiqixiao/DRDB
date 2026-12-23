# DRDB changes for research teams

Use this page to check which workflows your team can try. Ask your administrator which version and optional features your lab runs. Dates and versions below refer to the repository, so individual installations may differ.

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
