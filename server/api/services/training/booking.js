const { randomUUID } = require("crypto");
const moment = require("moment-timezone");
const { retry, eligible, complete, text, requireInput } = require("./scenarios");
const forms = require("../googleFormsOffer");
const account = require("./account");
const calendar = "https://www.googleapis.com/calendar/v3/calendars";
const driveLiteral = value => value.replace(/['\\]/g, ch => "\\" + ch);
const drive = "https://www.googleapis.com/drive/v3/files";
const hour = 3600000;
const overlaps = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < hour;
const stamp = (iso, zone) =>
  moment(iso)
    .tz(zone)
    .format("ddd, MMM D YYYY [at] h:mm A z");
const future = value => {
  requireInput(typeof value === "string" && Date.parse(value) > Date.now(), "Choose a future time.");
  return new Date(value).toISOString();
};
async function remove(auth, url) {
  try {
    await auth.request({ url, method: "DELETE", params: { sendUpdates: "none" } });
  } catch (error) {
    if (![404, 410].includes(Number(error.response?.status ?? error.code))) throw error;
  }
}

function googleOps(session, w, client, save) {
  const r = w.resources;
  const { auth } = client;
  const url = () => {
    requireInput(
      r.calendar && r.calendar !== "primary" && r.calendar !== client.email,
      "Missing practice calendar.",
      409
    );
    return calendar + "/" + encodeURIComponent(r.calendar);
  };
  async function event(time, summary, existing, tentative = false) {
    const id = existing || randomUUID().replace(/-/g, "");
    const data = {
      summary: "[DRDB TRAINING] " + summary,
      status: tentative ? "tentative" : "confirmed",
      start: { dateTime: time },
      end: { dateTime: new Date(+new Date(time) + hour).toISOString() }
    };
    if (!existing) data.id = id;
    await auth.request({
      url: url() + "/events" + (existing ? "/" + id : ""),
      method: existing ? "PATCH" : "POST",
      params: { sendUpdates: "none" },
      data
    });
    return id;
  }
  async function setup() {
    const summary = "DRDB Training " + session.id + " " + randomUUID();
    r.pendingCalendar = summary;
    await save();
    const result = await auth.request({ url: calendar, method: "POST", data: { summary, timeZone: w.zone } });
    r.calendar = result.data.id;
    delete r.pendingCalendar;
    await save();
    if (!w.studyId) return;
    r.pendingFolder = summary;
    await save();
    const folder = await auth.request({
      url: drive,
      method: "POST",
      data: { name: summary, mimeType: "application/vnd.google-apps.folder" }
    });
    r.folder = folder.data.id;
    delete r.pendingFolder;
    await save();
    await event(w.busy, "Room in use");
    for (const v of w.visits.filter(
      v => v.status === "Confirmed" && !v.completed && Date.parse(v.time) > Date.now()
    )) {
      v.event = await event(v.time, "Practice visit " + v.id);
      await save();
    }
  }
  async function release() {
    for (const id of r.holds) await remove(auth, url() + "/events/" + id);
    r.holds = [];
    if (r.offer) await forms.closeForm(auth, r.offer.formId);
    delete r.offer;
  }
  async function cleanup() {
    if (r.pendingCalendar) {
      const matches = [];
      let pageToken;
      do {
        const { data } = await auth.request({
          url: "https://www.googleapis.com/calendar/v3/users/me/calendarList",
          params: { pageToken, minAccessRole: "owner" }
        });
        matches.push(
          ...(data.items || []).filter(
            item =>
              item.summary === r.pendingCalendar &&
              !item.primary &&
              item.accessRole === "owner" &&
              item.id.endsWith("@group.calendar.google.com")
          )
        );
        pageToken = data.nextPageToken;
      } while (pageToken);
      requireInput(matches.length <= 1, "Multiple calendars match. An administrator must review cleanup.");
      if (matches.length) r.calendar = matches[0].id;
      delete r.pendingCalendar;
    }
    if (r.pendingFolder) {
      const { data } = await auth.request({
        url: drive,
        params: {
          q:
            "trashed=false and mimeType='application/vnd.google-apps.folder' and name='" +
            driveLiteral(r.pendingFolder) +
            "'",
          fields: "nextPageToken,files(id)"
        }
      });
      requireInput(
        !data.nextPageToken && (data.files || []).length <= 1,
        "An administrator must review matching training folders."
      );
      if (data.files?.length === 1) r.folder = data.files[0].id;
      delete r.pendingFolder;
    }
    if (r.pendingForm) {
      const { data } = await auth.request({
        url: "https://www.googleapis.com/drive/v3/files",
        params: { q: "trashed=false and name='" + driveLiteral(r.pendingForm) + "'", fields: "nextPageToken,files(id)" }
      });
      requireInput(
        !data.nextPageToken && (data.files || []).length <= 1,
        "An administrator must review matching forms."
      );
      for (const file of data.files || []) r.forms.push(file.id);
      delete r.pendingForm;
    }
    for (const id of new Set(r.forms)) {
      try {
        await forms.trashForm(auth, id);
      } catch (err) {
        if (Number(err.response?.status ?? err.code) !== 404) throw err;
      }
    }
    if (r.folder) {
      const { data } = await auth.request({
        url: drive,
        params: { q: "'" + driveLiteral(r.folder) + "' in parents and trashed=false", fields: "nextPageToken,files(id)" }
      });
      requireInput(!data.files?.length, "Remove unrelated files from the training folder before cleanup.");
      try {
        await auth.request({ url: drive + "/" + r.folder, method: "PATCH", data: { trashed: true } });
      } catch (error) {
        if (Number(error.response?.status ?? error.code) !== 404) throw error;
      }
    }
    if (r.calendar) {
      try {
        await auth.request({ url: url(), method: "DELETE" });
      } catch (error) {
        if (![404, 410].includes(Number(error.response?.status ?? error.code))) throw error;
      }
    }
  }
  async function send(familyId, subject, content) {
    requireInput(
      session.emailVerifiedAt && session.googleAccountId === client.email,
      "Verify the training account."
    );
    const [local, domain] = session.simulatedEmail.split("@");
    const alias = local + "+drdb-s" + session.id + "-f" + familyId;
    const to =
      domain === "gmail.com" && !local.includes("+") && alias.length <= 64
        ? alias + "@" + domain
        : session.simulatedEmail;
    // A verified inbox may not support plus addressing. Give every provider
    // a stable, searchable family reference without inventing a recipient.
    const reference = "[S" + session.id + " F" + familyId + "]";
    await account.deliver(client, to, reference + " " + subject, content);
  }
  async function offer(times) {
    await release();
    w.awaiting = false;
    delete w.response;
    const labels = times.map(t => stamp(t, w.zone));
    r.pendingForm = "DRDB Training " + session.id + " " + randomUUID();
    await save();
    const form = await forms.createOfferForm(
      auth,
      labels,
      async id => {
        r.forms.push(id);
        delete r.pendingForm;
        await save();
      },
      { title: "Practice family · Choose a visit time", documentTitle: r.pendingForm }
    );
    const formUrl = drive + "/" + encodeURIComponent(form.formId);
    const file = await auth.request({ url: formUrl, params: { fields: "parents" } });
    await auth.request({
      url: formUrl,
      method: "PATCH",
      params: {
        addParents: r.folder,
        removeParents: file.data.parents?.join(",")
      },
      data: {}
    });
    w.awaiting = false;
    r.offer = {
      formId: form.formId,
      question: form.choiceQuestionId,
      labels,
      times,
      expires: Date.now() + 48 * hour
    };
    w.slots = times;
    delete w.response;
    await save();
    for (const time of times) {
      r.holds.push(await event(time, "Tentative visit", null, true));
      await save();
    }
    requireInput(/^https:\/\/docs\.google\.com\/forms\//.test(form.responderUrl), "Unexpected offer URL.");
    await send(
      w.visits[0].familyId,
      "Choose an appointment",
      '<p><a href="' + form.responderUrl + '">Choose a practice visit</a></p>'
    );
    complete(w, "offer");
    w.awaiting = true;
    delete w.offerResult;
  }
  async function poll() {
    const current = r.offer;
    if (!current) return;
    const expired = !w.awaiting || Date.now() >= current.expires;
    const responses = expired ? [] : await forms.listResponses(auth, current.formId);
    if (!expired && !responses.length) return;
    const answer = responses[0]?.answers?.[current.question]?.textAnswers?.answers?.[0]?.value;
    const selected = current.times[current.labels.indexOf(answer)];
    w.response = selected && Date.parse(selected) > Date.now() ? selected : null;
    w.offerResult = w.response ? "selected" : expired ? "expired" : "declined";
    w.awaiting = false;
    await release();
  }
  async function occupied(times, ignore) {
    const starts = times.map(t => Date.parse(t));
    let pageToken;
    do {
      const { data } = await auth.request({
        url: url() + "/events",
        params: {
          singleEvents: true,
          timeMin: new Date(Math.min(...starts)).toISOString(),
          timeMax: new Date(Math.max(...starts) + hour).toISOString(),
          pageToken
        }
      });
      if (
        (data.items || []).some(
          e =>
            !ignore.includes(e.id) &&
            e.status !== "cancelled" &&
            e.transparency !== "transparent" &&
            starts.some(
              start =>
                Date.parse(e.start.dateTime || e.start.date) < start + hour &&
                Date.parse(e.end.dateTime || e.end.date) > start
            )
        )
      )
        return true;
      pageToken = data.nextPageToken;
    } while (pageToken);
    return false;
  }
  return {
    setup,
    cleanup,
    event,
    offer,
    poll,
    send,
    release,
    occupied,
    cancel: id => remove(auth, url() + "/events/" + id)
  };
}

function siblings(w, input, incremental = false) {
  const family = w.families.find(f => f.id === w.siblingId);
  requireInput(
    w.curriculum && family && Array.isArray(input.assignments) && input.assignments.length === 2,
    "Assign both children."
  );
  const others = w.visits.filter(v => v.familyId !== family.id);
  const visits = input.assignments.map((item, i) => {
    if (incremental && !item) return null;
    const study = w.studies.find(s => s.id === item?.studyId);
    requireInput(
      // The first sibling's follow-up date does not block the second half of the same family booking.
      study && !eligible({ ...w, visits: others }, { ...family, nextContact: null }, i, study),
      "Check each child's eligibility."
    );
    requireInput(
      w.staff.some(p => p.id === item.staffId),
      "Assign an experimenter to each child."
    );
    const time = future(item.time);
    const start = moment.tz(time, w.zone);
    requireInput(
      start.hour() >= 9 && start.hour() < 12 && !start.minute(),
      "Choose whole hours between 9 am and noon."
    );
    requireInput(
      !overlaps(time, w.busy) &&
        !others.some(v => v.status === "Confirmed" && v.time && overlaps(time, v.time)) &&
        !(w.awaiting && w.slots.some(t => overlaps(time, t))) &&
        !(w.response && !w.done.confirm && overlaps(time, w.response)),
      "The practice room is occupied."
    );
    return {
      id:
        w.visits.find(v => v.familyId === family.id && v.child === i)?.id ||
        Math.max(...w.visits.map(v => v.id)) + i + 1,
      familyId: family.id,
      child: i,
      studyId: study.id,
      time,
      staffId: item.staffId,
      status: "Confirmed"
    };
  });
  if (incremental && visits.includes(null)) {
    w.visits = [...others, ...visits.filter(Boolean)];
    return;
  }
  requireInput(visits[0].studyId !== visits[1].studyId, "Choose two different studies.");
  requireInput(
    Math.abs(Date.parse(visits[0].time) - Date.parse(visits[1].time)) === hour,
    "Choose consecutive hours on the same morning."
  );
  if (input.draft || !incremental) family.confirmation = text(input.draft, 2000);
  w.visits = [...others, ...visits];
  if (family.confirmation) complete(w, "siblings");
}

function multistudy(w, input) {
  const family = w.families.find(f => f.id === w.multiId);
  requireInput(w.curriculum && family, "Start a new training session to practice this case.");
  requireInput(!w.done.multistudy, "This visit is already booked.", 409);
  const items = input.appointments;
  requireInput(
    Array.isArray(items) && items.length >= 2,
    "Add a second study to the same visit before confirming."
  );
  requireInput(new Set(items.map(a => a.studyId)).size === items.length, "Choose different studies.");
  for (const item of items) {
    const study = w.studies.find(s => s.id === item.studyId);
    requireInput(study && !eligible(w, family, 0, study), "Check the child's eligibility for each study.");
    requireInput(w.staff.some(p => p.id === item.staffId), "Assign an experimenter to each study.");
  }
  const time = future(input.time);
  requireInput(
    !overlaps(time, w.busy) &&
      !w.visits.some(v => v.status === "Confirmed" && v.time && overlaps(time, v.time)) &&
      !(w.awaiting && w.slots.some(t => overlaps(time, t))) &&
      !(w.response && !w.done.confirm && overlaps(time, w.response)),
    "The practice room is occupied."
  );
  const [first, ...more] = items.map(({ studyId, staffId }) => ({ studyId, staffId }));
  w.visits.push({
    id: Math.max(...w.visits.map(v => v.id)) + 1,
    familyId: family.id,
    child: 0,
    ...first,
    more,
    time,
    status: "Confirmed"
  });
  complete(w, "multistudy");
}

async function book(w, input, google) {
  if (input.action === "retry") {
    if (input.scenario === "confirm" && w.curriculum && w.done.confirm && w.visits[0].event) {
      requireInput(google, "Practice calendar unavailable.");
      await google.cancel(w.visits[0].event);
    }
    return retry(w, input.scenario);
  }
  if (input.action === "siblings") return siblings(w, input);
  if (w.curriculum && input.action !== "poll") {
    requireInput(
      { offer: 1, confirm: 1, move: 2, cancel: 3 }[input.action] === input.visitId,
      "Use the appointment for this scenario."
    );
    if (input.action === "move") text(input.reason, 500);
  }
  const { action } = input;
  if (action === "poll" && google) return google.poll();
  const v = w.visits.find(row => row.id === input.visitId);
  requireInput(v && !v.completed, "Choose an open practice appointment.");
  const family = w.families.find(f => f.id === v.familyId);
  requireInput(family && !family.blocked, "Do not contact this family.");
  const conflict = t =>
    overlaps(t, w.busy) ||
    w.visits.some(
      other => other !== v && other.status === "Confirmed" && other.time && overlaps(t, other.time)
    ) ||
    (v.id !== 1 && w.response && !w.done.confirm && overlaps(t, w.response)) ||
    (v.id !== 1 && w.awaiting && w.slots.some(slot => overlaps(t, slot)));
  if (action === "offer") {
    requireInput(
      (google || w.practiceOffers) &&
        v.id === 1 &&
        v.status === "TBD" &&
        input.slots?.length === 3 &&
        Array.isArray(input.slots),
      "Choose three offer times."
    );
    const times = input.slots.map(future);
    if (
      times.some((t, i) => conflict(t) || times.slice(0, i).some(other => overlaps(t, other))) ||
      (google && (await google.occupied(times, w.resources.holds)))
    ) {
      w.warning = true;
      w.conflict = true;
      return;
    }
    if (!w.curriculum) requireInput(w.warning, "Check the initial room conflict first.");
    w.conflict = false;
    if (google) await google.offer(times);
    else {
      w.slots = times;
      // The fictional family chooses the second slot in the in-app exercise.
      w.response = times[1];
      w.offerResult = "selected";
      complete(w, "offer");
    }
    return;
  }
  if (action === "cancel") {
    requireInput(
      v.status === "Confirmed" && (v.id === 3 || Date.parse(v.time) > Date.now()),
      "Choose a future confirmed visit."
    );
    requireInput(v.id !== 2 || w.done.move, "Reschedule visit #2 before cancelling it.");
    v.reason = text(input.reason, 500);
    if (google && v.event) await google.cancel(v.event);
    delete v.event;
    v.status = "Cancelled";
    if (v.id === 3) complete(w, "cancel");
    return;
  }
  const moved = action === "move";
  requireInput(
    moved ? v.status === "Confirmed" : action === "confirm" && ["TBD", "Rescheduling"].includes(v.status),
    "This appointment has changed.",
    409
  );
  const time = future(input.time);
  if ((google || w.practiceOffers) && v.id === 1 && !moved)
    requireInput(
      w.response === time && w.done.offer && !w.awaiting,
      "Check the family response before confirming."
    );
  requireInput(
    !conflict(time) && time !== v.time,
    "Choose another time. This hour is occupied or unchanged."
  );
  const staff = w.staff.find(p => p.id === input.staffId);
  requireInput(staff, "Choose an experimenter.");
  if (google) {
    requireInput(
      !(await google.occupied([time], [v.event])),
      "This hour is occupied on the training calendar."
    );
    v.event = await google.event(time, "Practice visit " + v.id, v.event);
  }
  Object.assign(v, { time, staffId: staff.id, status: "Confirmed" });
  if (v.id === 1 && !moved) complete(w, "confirm");
  if (v.id === 2 && moved) {
    if (w.curriculum) v.reason = text(input.reason, 500);
    complete(w, "move");
  }
}
module.exports = { googleOps, book, siblings, multistudy };
