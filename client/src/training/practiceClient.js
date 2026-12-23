import { roomEvents, eventId, availability } from "./calendar.js";
import { inboxRequest } from "./inbox.js";
import moment from "moment-timezone";
const criteria = {
  ASDParticipant: "ASD",
  PrematureParticipant: "PrematureBirth",
  VisionLossParticipant: "VisionLoss",
  HearingLossParticipant: "HearingLoss",
  IllParticipant: "Illness"
};
const local = (value, zone) => (value ? moment.tz(value, zone).format("YYYY-MM-DDTHH:mm") : null);
const fail = message => {
  throw new Error(message);
};

// Build acyclic copies. The ordinary editors mutate nested values before saving.
export function project(w, profile) {
  const personnel = w.staff.map(p => ({
    id: p.id,
    Name: p.name,
    Email: "staff" + p.id + "@example.invalid",
    Active: 1,
    Retired: 0
  }));
  const studies = w.studies.map(s => ({
    id: s.id,
    StudyName: s.name,
    StudyType: s.type || "In-person",
    Completed: 0,
    FK_Lab: profile.lab,
    Lab: { id: profile.lab, LabName: profile.labName, PI: "Practice" },
    AgeGroups: (s.ages.length ? s.ages : [[0, 240]]).map(([MinAge, MaxAge]) => ({ MinAge, MaxAge })),
    ParticipationRules: s.rules,
    Experimenters: personnel,
    Prerequisites: [],
    Exclusions: [],
    EmailTemplate: "Practice visit",
    Description: "Practice study",
    ...Object.fromEntries(
      Object.keys(criteria).map(k => [
        k,
        s.only.includes(k) ? "Only" : s.exclude.includes(k) ? "Exclude" : "Include"
      ])
    )
  }));
  const schedules = [],
    children = [];
  const families = w.families.map(f => {
    const base = {
      id: f.id,
      NamePrimary: f.name,
      Email: f.email ?? (f.id === w.registeredId ? "" : "family" + f.id + "@example.invalid"),
      Phone: f.phone ?? (f.id === w.registeredId ? "" : "5555550100"),
      LanguagePrimary: f.id === w.registeredId ? f.language || "" : "English",
      Note: f.note || "",
      NextContactDate: f.nextContact,
      NextContactNote: f.nextNote,
      NoMoreContact: f.blocked,
      TrainingSet: 1,
      Conversations: f.notes.map((Conversation, i) => ({
        id: i + 1,
        Conversation,
        FK_Family: f.id,
        Time: new Date().toISOString()
      }))
    };
    // The normal UI records a declined invitation at recruitment, before a schedule exists.
    const invitation = w.visits.find(v => v.id === 9 && v.familyId === f.id && !w.done.decline);
    const visits = w.visits.filter(v => v.familyId === f.id && v !== invitation);
    const kids = f.children.map((c, i) => ({
      id: f.id * 10 + i,
      FK_Family: f.id,
      Family: base,
      Name: c.name,
      DoB: c.dob,
      Sex: c.sex || "",
      Language: c.language,
      Age: moment.tz(w.zone).diff(moment.tz(c.dob, w.zone), "days"),
      IdWithinFamily: String.fromCharCode(65 + i),
      ...Object.fromEntries(
        Object.entries(criteria).map(([k, name]) => [name, Number(c.traits.includes(k))])
      ),
      Appointments: [
        ...c.history
          .filter(id => !visits.some(v => v.child === i && v.studyId === id && v.completed))
          .map(id => ({
            FK_Study: id,
            Study: studies.find(s => s.id === id) || { StudyName: "Previous study" },
            Schedule: { Status: "Confirmed", Completed: 1 }
          })),
        ...visits
          .filter(v => v.child === i)
          .flatMap(v => [v, ...(v.more || []).map(extra => ({ ...v, ...extra }))])
          .map(v => ({
            FK_Study: v.studyId,
            FK_Schedule: v.id,
            Study: studies.find(s => s.id === v.studyId),
            Schedule: {
              id: v.id,
              Status: v.status,
              Completed: Number(!!v.completed),
              AppointmentTime: v.time
            }
          }))
      ]
    }));
    const household = { ...base, Children: kids };
    const rows = visits.map(v => {
      const status =
        [5, 9, 10].includes(v.id) && ["Interested", "Left a message", "Follow up later"].includes(v.status)
          ? "TBD"
          : v.status;
      // A visit can cover several studies. Each one is its own appointment.
      const apps = [v, ...(v.more || [])].map((a, i) => ({
        id: i ? v.id * 100 + i : v.id,
        FK_Family: f.id,
        FK_Study: a.studyId,
        FK_Child: kids[v.child].id,
        FK_Schedule: v.id,
        calendarEventId: v.status === "Confirmed" && v.time ? eventId(v.id) : null,
        Child: kids[v.child],
        Study: studies.find(s => s.id === a.studyId),
        Family: base,
        PrimaryExperimenter: personnel.filter(p => p.id === a.staffId),
        SecondaryExperimenter: []
      }));
      return {
        id: v.id,
        FK_Family: f.id,
        Family: household,
        Status: status,
        AppointmentTime: v.time,
        Note: v.reason || f.note || "",
        Completed: Number(!!v.completed),
        Appointments: apps,
        DeferredUntil: v.id === 10 ? f.nextContact : null,
        DeferredNote: v.id === 10 ? f.notes[0] : null,
        createdAt: new Date().toISOString()
      };
    });
    schedules.push(...rows);
    const family = { ...household, Schedules: rows, Appointments: rows.flatMap(s => s.Appointments) };
    children.push(
      ...kids.map((c, i) => ({
        ...c,
        Family: family,
        eligibility: f.children[i].eligibility,
        invitation: invitation?.studyId,
        target: f.target
      }))
    );
    return family;
  });
  return { families, schedules, children, studies, personnel };
}

const matches = (f, p) =>
  [
    ["id", p.FamilyId || p.id],
    ["NamePrimary", p.NamePrimary],
    ["Email", p.Email],
    ["Phone", p.Phone],
    ["NameSecondary", p.NameSecondary]
  ].every(
    ([key, value]) =>
      !value ||
      (key === "id"
        ? +value === f.id
        : String(f[key] || "")
            .toLowerCase()
            .includes(value.trim().toLowerCase()))
  );
function page(key, rows, p) {
  const offset = Number(p.offset) || 0,
    limit = Number(p.limit) || 100;
  return { [key]: rows.slice(offset, offset + limit), pagination: { offset, limit, total: rows.length } };
}
function offerState(w, id) {
  const slots = w.slots.map((startAt, i) => ({
    startAt,
    id: i + 1,
    label: moment.tz(startAt, w.zone).format("lll")
  }));
  const slot = slots.find(s => s.startAt === w.response);
  return {
    practice: true,
    emailReady: w.emailReady,
    awaiting: w.awaiting,
    timeZone: w.zone,
    formsReady: true,
    canOffer: id === 1 && !w.done.confirm && !w.awaiting,
    scheduleStatus: w.visits.find(v => v.id === id)?.status,
    room: { name: "Practice room" },
    initial: w.slots.map(t => local(t, w.zone)),
    offer:
      id === 1 && slot
        ? {
            id: 1,
            scheduleId: 1,
            status: "responded",
            timeZone: w.zone,
            links: [],
            slots,
            current: !w.done.confirm,
            durationMinutes: 60,
            expiresAt: w.response,
            response: { slot, respondedAt: w.done.offer }
          }
        : null
  };
}

export function practiceClient(bridge) {
  let search = "";
  const read = () => project(bridge.read(), bridge.profile);
  // Family notes autosave on each edit. Serialize writes against the current revision.
  let tail = Promise.resolve();
  const save = input => {
    const pending = tail.then(() => bridge.save(input));
    tail = pending.catch(() => {});
    return pending;
  };
  const record = (op, familyId, fields = {}) => save({ action: "record", op, familyId, ...fields });
  async function request(method, path, p = {}) {
    const w = bridge.read();
    const { families, children, schedules, studies, personnel } = project(w, bridge.profile);
    if (path.startsWith("family-email-replies"))
      return inboxRequest({ w, schedules, profile: bridge.profile, method, path, p, save });
    const time = t => (t ? moment.tz(t, w.zone).toISOString() : null);
    if (path === "user/checklogin") return { success: true };
    if (path.startsWith("RTU/")) return [];
    if (method === "get") {
      if (path === "study/") return p.Completed === 0 ? studies.filter(s => s.id !== -1) : studies;
      if (path === "personnel/") return personnel;
      if (path === "family/" || path === "family/followup") {
        if (p.NamePrimary) search = p.NamePrimary;
        return page(
          "families",
          families.filter(
            f =>
              matches(f, p) &&
              (!p.childName || f.Children.some(c => c.Name.toLowerCase().includes(p.childName.toLowerCase())))
          ),
          p
        );
      }
      if (path === "child/") {
        if (p.id) return children.filter(c => c.id === +p.id);
        return page(
          "children",
          children.filter(
            c =>
              ((c.target === p.studyID && !c.eligibility[p.studyID]) || c.invitation === p.studyID) &&
              c.Age >= p.minAge * 30.5 - 1 &&
              c.Age <= p.maxAge * 30.5
          ),
          p
        );
      }
      if (path === "schedule/deferred-follow-ups")
        return page(
          "schedules",
          schedules.filter(s => s.DeferredUntil),
          p
        );
      if (path === "schedule/emails") return { messages: [], conversations: [] };
      if (path === "schedule/upcoming")
        return schedules
          .filter(s => s.Status === "Confirmed" && Date.parse(s.AppointmentTime) > Date.now())
          .sort((a, b) => Date.parse(a.AppointmentTime) - Date.parse(b.AppointmentTime));
      if (path.startsWith("schedule/")) {
        const rows = schedules.filter(s => {
          if ((p.id && +p.id !== s.id) || !matches(s.Family, { ...p, id: null })) return false;
          if (
            (p.Status?.length && !p.Status.includes(s.Status)) ||
            (p.StudyName?.length && !s.Appointments.some(a => p.StudyName.includes(a.FK_Study)))
          )
            return false;
          const day = local(s.AppointmentTime, w.zone)?.slice(0, 10);
          if (
            (p.AppointmentTimeAfter && (!day || day < p.AppointmentTimeAfter)) ||
            (p.AppointmentTimeBefore && (!day || day > p.AppointmentTimeBefore))
          )
            return false;
          const now = moment.tz(w.zone);
          if (path === "schedule/today" || path === "schedule/tomorrow")
            return day === now.add(path.endsWith("today") ? 0 : 1, "day").format("YYYY-MM-DD");
          if (path === "schedule/week") return day && moment.tz(day, w.zone).isSame(now, "week");
          if (path === "schedule/followups") return ["TBD", "Rescheduling", "No Show"].includes(s.Status);
          return true;
        });
        return page("schedules", rows, p);
      }
      if (path.endsWith("/holds")) return { count: 0, offers: [] };
      if (path.startsWith("schedule-offers/schedule/")) return offerState(w, +path.split("/")[2]);
      if (path === "schedule-offers/summaries")
        return (w.response || w.awaiting) && !w.done.confirm
          ? { 1: { status: w.awaiting ? "active" : "responded" } }
          : {};
      if (path.startsWith("family-emails/")) return { messages: [] };
      return [];
    }
    if (method !== "post") fail("This action is unavailable in training.");
    if (path === "family/add" || path === "family/") {
      if (path === "family/add" && !search) fail("Search by Caregiver Name before adding a new family.");
      await record(path === "family/add" ? "register" : "details", p.id, {
        search,
        name: p.NamePrimary,
        email: p.Email,
        phone: p.Phone,
        language: p.LanguagePrimary,
        note: p.Note,
        blocked: p.NoMoreContact,
        date:
          p.LastContactDate && p.NextContactDate && path === "family/"
            ? moment.tz(p.NextContactDate, w.zone).format("YYYY-MM-DD")
            : undefined,
        reason: p.NextContactNote
      });
      return { id: p.id || bridge.read().registeredId };
    }
    if (path === "child/merge") {
      const [other] = p.secondaryChildIds;
      const familyId = Math.floor(p.primaryChildId / 10);
      if (p.secondaryChildIds.length !== 1 || Math.floor(other / 10) !== familyId)
        fail("Merge two records from the same family.");
      await record("merge", familyId, { keep: p.primaryChildId % 10 });
      return {};
    }
    if (path === "child/add" || path === "child/") {
      await record("child", p.FK_Family, {
        child: path === "child/" ? p.id % 10 : null,
        name: p.Name,
        dob: p.DoB,
        sex: p.Sex,
        language: p.Language || p.HomeLanguage
      });
      return read()
        .children.filter(c => c.FK_Family === p.FK_Family)
        .at(-1);
    }
    if (path === "conversation/") {
      await record("conversation", p.FK_Family, { note: p.Conversation });
      return { id: bridge.read().revision };
    }
    if (path === "schedule-offers/check-replies") return { complete: true };
    if (path.endsWith("/booking-check")) {
      const slot = offerState(w, 1).offer?.response.slot;
      if (!slot) fail("The family has not selected a time.");
      return { ...availability(roomEvents(w), slot.startAt, 1), slot, room: { name: "Practice room" } };
    }
    if (path.startsWith("schedule-offers/schedule/")) {
      if (path.endsWith("/availability")) {
        const events = roomEvents(w),
          visitId = Number(path.split("/")[2]);
        return {
          slots: p.slots.map(input => ({
            input,
            ...availability(events, time(input), visitId, p.durationMinutes)
          }))
        };
      }
      if (p.durationMinutes !== 60) fail("Use one-hour appointments for this scenario.");
      if (p.practiceEmail !== w.emailReady) fail("Reopen Offer times to refresh your delivery choice.");
      await save({
        action: "offer",
        email: p.practiceEmail,
        visitId: +path.split("/")[2],
        slots: p.slots.map(time)
      });
      const updated = bridge.read();
      if (updated.conflict) fail("One or more times overlap. Choose three available hours.");
      return offerState(updated, 1);
    }
    if (path === "schedule/defer" || path === "schedule/complete") {
      const s = schedules.find(s => s.id === p.id);
      await record(path === "schedule/defer" ? "defer" : "attended", s.FK_Family, {
        date: p.DeferredUntil,
        note: p.DeferredNote
      });
      return read().schedules.find(s => s.id === p.id);
    }
    if (path === "schedule/" || path === "schedule/add") {
      const a = p.Appointments[0],
        familyId = p.FK_Family || a.FK_Family,
        child = a.FK_Child % 10;
      const details = {
        familyId,
        child,
        studyId: a.FK_Study,
        staffId: a.Experimenters?.[0],
        time: time(p.AppointmentTime),
        note: p.Note
      };
      if (familyId === w.multiId && p.Status === "Confirmed") {
        if (p.Appointments.some(x => x.FK_Child !== a.FK_Child)) fail("Book this visit for one child.");
        await record("multistudy", familyId, {
          time: details.time,
          appointments: p.Appointments.map(x => ({ studyId: x.FK_Study, staffId: x.Experimenters?.[0] }))
        });
        return read().schedules.find(s => s.FK_Family === familyId);
      }
      if (p.Appointments.length !== 1) fail("Schedule one child per hour.");
      if (familyId === w.siblingId && p.Status === "Confirmed") await record("sibling", familyId, details);
      else if (path === "schedule/add" && p.Status === "TBD") await save({ action: "recruit", ...details });
      else if (path === "schedule/add" && p.Status === "Rejected")
        await record("decline", familyId, { note: p.Note });
      else if (p.id === 13 && p.Status === "No Show") await record("missed", familyId, { note: p.Note });
      else if (p.id && ["Confirmed", "Cancelled"].includes(p.Status))
        await save({
          action: p.Status === "Cancelled" ? "cancel" : p.id === 2 ? "move" : "confirm",
          visitId: p.id,
          reason: p.Note,
          ...details
        });
      else fail("Review the scenario and choose the requested appointment and status.");
      return read().schedules.find(s =>
        p.id ? s.id === p.id : s.FK_Family === familyId && s.Appointments[0].FK_Child === a.FK_Child
      );
    }
    if (path.startsWith("cal/appointments/")) {
      const id = Number(path.split("/").at(-1));
      // Extra studies in a visit use appointment ids of visit id * 100 + n.
      const visit = w.visits.find(v => v.id === (id < 100 ? id : Math.floor(id / 100)));
      if (!visit) fail("Unknown practice visit.");
      const event = visit && roomEvents(w).find(e => e.id === eventId(visit.id));
      return {
        practice: true,
        eventId: event?.id || null,
        message: event ? "Practice room reserved." : "Practice room released."
      };
    }
    const s = schedules.find(s => s.id === p.scheduleId);
    const conversation = {
      token: "practice",
      selectionRevision: "practice",
      booking: "practice",
      appointmentTime: s?.AppointmentTime,
      locked: false
    };
    if (path === "gmail/conversation") return conversation;
    if (path === "gmail/invitation-opening") return { opening: "" };
    if (path === "gmail/preview")
      return {
        conversation,
        htmlBody: p.body,
        warning: "Practice preview only. No message will be delivered."
      };
    if (path === "gmail/send") {
      const note = new DOMParser().parseFromString(p.body, "text/html").body.textContent.trim();
      await record("draft", s?.FK_Family, { note: note.slice(0, 2000) });
      return {};
    }
    if (["schedule/tyEmail", "schedule/remind"].includes(path)) return {};
    fail("This operation is unavailable in the practice workspace.");
  }
  async function wrap(method, path, p) {
    try {
      return { data: await request(method, path, p) };
    } catch (e) {
      if (method !== "get" && e.message?.includes("unavailable")) bridge.report?.(e.message);
      throw Object.assign(new Error(e.message), {
        response: { status: 400, data: { error: e.message, message: e.message } }
      });
    }
  }
  return {
    get: (url, config) => wrap("get", url, config?.params),
    post: (url, p) => wrap("post", url, p),
    delete: url => wrap("delete", url),
    patch: (url, p) => wrap("patch", url, p)
  };
}
