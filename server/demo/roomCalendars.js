// Real-Google demo: gives every testing room of a lab a Google Calendar the
// connected account can write to. Availability checks read it, bookings and
// tentative offer holds are added to it.
//
// For each room, in order:
//   1. kept     its calendar is already in the account's list with write access;
//   2. linked   the account has a calendar named "<room> (DRDB demo)" (left by an
//               earlier reset), so the room uses it;
//   3. created  otherwise a new calendar with that name is created.
// Safe to repeat: a second run keeps everything, and a reset relinks the same
// calendars instead of making more.
const { google } = require("googleapis");

const WRITABLE = new Set(["owner", "writer"]);
const calendarName = (room) => `${room.name} (DRDB demo)`;

async function listCalendars(calendar) {
  const items = [];
  let pageToken;
  do {
    const { data } = await calendar.calendarList.list({ pageToken, maxResults: 250, showHidden: true });
    items.push(...(data.items || []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return items;
}

async function linkRoomCalendars({ model, labId, auth, timeZone }) {
  const calendar = google.calendar({ version: "v3", auth });
  const calendars = await listCalendars(calendar);
  const rooms = await model.testingRoom.findAll({ where: { FK_Lab: labId, voided: 0 }, order: [["id", "ASC"]] });
  const results = [];
  for (const room of rooms) {
    const current = calendars.find((c) => c.id === room.calendarId);
    if (current && WRITABLE.has(current.accessRole)) {
      results.push({ room: room.name, action: "kept", calendarId: current.id, summary: current.summaryOverride || current.summary });
      continue;
    }
    let target = calendars.find((c) => c.summary === calendarName(room) && WRITABLE.has(c.accessRole));
    let action = "linked";
    if (!target) {
      const { data } = await calendar.calendars.insert({
        requestBody: {
          summary: calendarName(room),
          description: "Created by the DRDB real-Google demo for this testing room. Safe to delete after testing.",
          timeZone,
        },
      });
      target = { id: data.id, summary: data.summary, accessRole: "owner" };
      calendars.push(target);
      action = "created";
    }
    await room.update({ calendarId: target.id, calendar: room.name });
    results.push({ room: room.name, action, calendarId: target.id, summary: target.summary });
  }
  return results;
}

// The last run, shown in the real-mode panel.
const last = { at: null, reason: null, results: [], error: null };

async function runForLab(labId, reason) {
  const model = require("../api/models/DRDB");
  const { getLabOAuth2Client } = require("../api/utils/emailUtil");
  const { getEffectiveTimezone } = require("../api/services/timezoneService");
  Object.assign(last, { at: new Date(), reason, results: [], error: null });
  try {
    last.results = await linkRoomCalendars({
      model, labId, auth: getLabOAuth2Client(labId), timeZone: await getEffectiveTimezone(labId),
    });
    for (const r of last.results) console.log(`[demo] Room calendar ${r.action}: ${r.room} -> ${r.summary} (${r.calendarId})`);
  } catch (error) {
    last.error = error.response?.data?.error?.message || error.message;
    console.error("[demo] Could not link room calendars:", last.error);
  }
  return last;
}

// Runs once now if the lab is connected, then whenever its token file is
// written (connecting or reconnecting Google in Settings).
function watchConnection(labId, tokenFile) {
  const fs = require("fs");
  const stamp = () => (fs.existsSync(tokenFile) ? fs.statSync(tokenFile).mtimeMs : null);
  let seen = stamp();
  if (seen) runForLab(labId, "start");
  const timer = setInterval(() => {
    const now = stamp();
    if (now && now !== seen) {
      seen = now;
      // Give the OAuth callback a moment to finish writing the file.
      setTimeout(() => runForLab(labId, "connected"), 1000);
    }
    seen = now;
  }, 3000);
  timer.unref();
}

module.exports = { linkRoomCalendars, calendarName, runForLab, watchConnection, last };
