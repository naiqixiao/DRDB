# WhatsApp messages to families

DRDB connects directly to Meta's WhatsApp Cloud API. It does not use Twilio, and either channel works without the other. Twilio is set up under **Settings > Text messages (Twilio)**, WhatsApp under **Settings > WhatsApp**.

## How it differs from texts

| Topic | Texts (Twilio) | WhatsApp (Meta) |
| --- | --- | --- |
| Booking messages | Wording edited in DRDB | A template approved by Meta |
| Replies | Any time in texting hours | Only within 24 hours of the parent's last message |
| STOP | Twilio and DRDB block the number | Only DRDB blocks it |
| Missed messages | DRDB asks Twilio every five minutes | Meta offers no way to ask, so the webhook must work |

A STOP on either channel blocks the number on both, for every lab. "Do not text" on the family page also covers both.

## Before contacting families

- Ask the ethics board and privacy office about WhatsApp separately. Messages pass through Meta, so approval for texts does not cover it.
- Add `"channels": ["sms", "whatsapp"]` to the enrollment coverage rules that cover WhatsApp. Rules without `channels` cover texts only.

## Set up Meta

1. In [Meta for Developers](https://developers.facebook.com/apps), create a business app and add WhatsApp.
2. Add one phone number per lab. Note its **Phone number ID** and **WhatsApp Business Account ID**. These are not the phone number.
3. Create a system user with access to the app and the WhatsApp account. Generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. In WhatsApp Manager, create the message templates: category Utility, with named variables. Use only `{{lab}}`, `{{when}}` and `{{where}}`, and include "reply STOP". DRDB shows suggested wording for each kind of message.

## Set up the server

Set these in `server/.env`, or in the root `.env` with Docker, then restart the backend.

| Variable | Value |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | The system user token |
| `WHATSAPP_APP_SECRET` | App settings > Basic > App secret |
| `WHATSAPP_VERIFY_TOKEN` | A long random text you choose |
| `WHATSAPP_PUBLIC_URL` | DRDB's public HTTPS address |
| `WHATSAPP_TEST_NUMBERS` | Comma-separated numbers for internal tests |
| `WHATSAPP_ENABLED` | `true` to allow sending |
| `WHATSAPP_FAMILIES_APPROVED` | Leave `false` until the approvals above are in place |
| `WHATSAPP_DAILY_MESSAGES` | Limit per lab, 200 by default |
| `WHATSAPP_GRAPH_VERSION` | Meta API version, `v27.0` by default |

## Connect the webhook

Keep verification query strings out of reverse-proxy access logs. The backend skips logging this route because the verification request contains a secret.

1. In the Meta app, open WhatsApp > Configuration. Enter `https://<your address>/api/whatsapp/webhook` and the verify token.
2. Subscribe to the `messages` field.
3. Subscribe the app to each lab's WhatsApp Business Account (`POST /<account id>/subscribed_apps`), if Meta has not already done so.

## Set up each lab

1. In **Settings > WhatsApp**, save the two IDs, the lab name and the visit location.
2. Choose an approved template for each kind of message.
3. As an Admin, send a test message, and answer it from the test phone.
4. Check that the "no webhook received" warning is gone. DRDB does not message families until Meta has reached the webhook for that number.

## Automatic reminders

The daily reminder job can use text and WhatsApp as well as email. This is off by default, and reminders then go by email, or to staff when the family has no email.

To turn it on for a server:

1. Choose an approved WhatsApp template for "Reminder" in each lab.
2. Make sure the enrollment coverage rule includes automatic reminders for the channel.
3. Set `MESSAGE_REMINDERS_ENABLED=true` and restart. `SMS_ENABLED` or `WHATSAPP_ENABLED` must also be true.

Each family is reminded on the channel last used for that booking, or else for the invitation, or else on their preferred channel. If there is no history or preference, DRDB uses the lab’s **Default contact method** in **Settings → Automation → Rules**. It starts as Email. Selecting WhatsApp does not enable messaging or change permissions. If that channel cannot be used, DRDB tries email, then another message channel, then asks staff to phone. If a message is refused or not delivered, DRDB sends one email, or one notice to staff. If it is unclear whether a message was sent, it sends nothing more.

A staff reminder sent or awaiting confirmation by email, text or WhatsApp replaces the automatic one for that booking. Families marked "do not contact" get none, on any channel.

## Existing installations

Startup adds the template header and the lab phone number ID for the latest incoming WhatsApp message. The manual fallback is `MySQL/migrate_whatsapp.sql`. Back up the database before migrating. For older conversations without a recorded sender ID, wait for a new message to the current lab number before replying. Messages to retired lab numbers still count for STOP.

## Known limits

- If it is unclear whether a message was sent, DRDB does not send it again. Meta has no message log, so ask the family.
- A parent with a WhatsApp username may hide their number. Their message still appears in the queue, but cannot be linked or answered there.
- WhatsApp does not confirm a STOP to the parent.
- Reminders by text or WhatsApp carry no meeting link, so online visits are reminded by email when the family has one.
