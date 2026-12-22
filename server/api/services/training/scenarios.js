const { lessons, outcomes, recordCases, casesFor } = require("./curriculum");
const moment = require("moment-timezone");
const {
  getParticipationGroups,
  matchesParticipationRules,
  validateParticipationGroups
} = require("../../utils/participationRules");

function requireInput(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status, trainingError: true });
}

function text(value, max = 100) {
  requireInput(
    typeof value === "string" && value.trim() && value.length <= max,
    "Enter valid practice details."
  );
  return value.trim();
}

const needs = [
  "ASDParticipant",
  "PrematureParticipant",
  "VisionLossParticipant",
  "HearingLossParticipant",
  "IllParticipant"
];

async function catalog(lab) {
  const db = require("../../models/DRDB");
  const rows = await db.study.findAll({
    where: { FK_Lab: lab, Completed: 0 },
    attributes: ["id", "StudyName", "StudyType", "ParticipationRules", ...needs],
    include: [
      { model: db.studyAgeGroup, as: "AgeGroups" },
      ...["Prerequisites", "Exclusions"].map(as => ({
        model: db.study,
        as,
        attributes: ["id"],
        through: { attributes: [] }
      }))
    ],
    order: [["id", "ASC"]]
  });
  const staff = await db.personnel.findAll({
    attributes: ["id", "Name"],
    where: { FK_Lab: lab, Active: 1, Retired: 0 },
    order: [["Name", "ASC"]]
  });
  return {
    staff: staff.map(p => ({ id: p.id, name: p.Name })),
    studies: rows.map(row => {
      const study = row.toJSON();
      return {
        id: study.id,
        name: study.StudyName,
        type: study.StudyType,
        ages: study.AgeGroups.map(g => [Number(g.MinAge), Number(g.MaxAge)]),
        rules: getParticipationGroups(study),
        only: needs.filter(k => study[k] === "Only"),
        exclude: needs.filter(k => study[k] === "Exclude")
      };
    }),
    zone: await require("../timezoneService").getEffectiveTimezone(lab)
  };
}

function reason(child, study, zone) {
  const days = moment
    .tz(zone)
    .startOf("day")
    .diff(moment.tz(child.dob, zone), "days");
  if (
    study.ages.length &&
    !study.ages.some(([min, max]) => days >= min * 30.5 - 1 && days <= max * 30.5 - 1)
  ) {
    return "Outside the study age window";
  }
  if (study.only.some(k => !child.traits.includes(k)) || study.exclude.some(k => child.traits.includes(k))) {
    return "Participant criteria do not match";
  }
  const past = child.history.map(FK_Study => ({ FK_Study, Schedule: { Status: "Confirmed", Completed: 1 } }));
  if (!matchesParticipationRules({ ParticipationRules: study.rules }, past))
    return "Prerequisite or exclusion rule";
  return "";
}

// Stand-ins for a lab with no usable study. Their age windows overlap, so one
// child can be booked into both and two siblings can each take one.
const practiceStudies = () =>
  [
    [-11, "Practice word learning", "Behavioural"],
    [-12, "Practice looking time", "EyeTracking"]
  ].map(([id, name, type]) => ({ id, name, type, ages: [[6, 24]], rules: [], only: [], exclude: [] }));

function seed({ studies, staff, zone }, level) {
  const now = moment.tz(zone);
  const time = (d, hour) =>
    now
      .clone()
      .add(d, "days")
      .startOf("day")
      .hour(hour)
      .toISOString();
  const w = {
    studies,
    staff,
    zone,
    level,
    practiceOffers: true,
    curriculum: 1,
    revision: 0,
    done: {},
    families: [],
    visits: [],
    busy: time(2, 10),
    slots: [time(2, 10), time(2, 13), time(3, 11)],
    resources: { forms: [], holds: [] }
  };
  const names = [
    "Rowan",
    "Indigo",
    "Sage",
    "River",
    "Hazel",
    "Ash",
    "Fern",
    "Willow",
    "Cedar",
    "Ivy",
    "Reed",
    "Sky"
  ];
  function family(name, age = 365, study) {
    const id = w.families.length + 1;
    const history = study
      ? study.rules.flatMap(g =>
          g.operator === "NONE"
            ? []
            : g.operator === "ALL"
            ? g.studyIds
            : [
                g.studyIds.find(n => !study.rules.some(r => r.operator === "NONE" && r.studyIds.includes(n)))
              ].filter(Boolean)
        )
      : [];
    const child = {
      name: names[(id + 4) % names.length],
      dob: now
        .clone()
        .subtract(age, "days")
        .format("YYYY-MM-DD"),
      traits: study?.only || [],
      history: [...new Set(history)]
    };
    const row = { id, name, children: [child], notes: [], blocked: false };
    w.families.push(row);
    return row;
  }
  const first = family("Practice Rowan");
  first.children.push({
    ...first.children[0],
    name: "Alex",
    dob: now
      .clone()
      .subtract(4, "years")
      .format("YYYY-MM-DD")
  });
  first.notes.push("Parent prefers weekday mornings. Ask about parking when confirming.");
  family("Practice Cedar").blocked = true;
  function recruitFamily(study) {
    if (!validateParticipationGroups(study.rules)) return;
    const [low, high] = study.ages[0] || [6, 24];
    const row = family("Practice " + study.name, Math.floor((low + high) * 15.25), study);
    if (reason(row.children[0], study, zone)) {
      w.families.pop();
      return;
    }
    row.target = study.id;
    if (!w.studyId) w.studyId = study.id;
  }
  studies.forEach(recruitFamily);
  if (!w.studyId) {
    studies = practiceStudies();
    w.studies = studies;
    w.practiceStudies = true;
    studies.forEach(recruitFamily);
  }
  const template = w.families.find(f => f.target === w.studyId);
  const study = studies.find(s => s.id === w.studyId);
  const older = family(
    "Practice Oak",
    Math.ceil(Math.max(60, ...study.ages.map(a => a[1])) * 30.5 + 100),
    study
  );
  older.notes.push("Check the child's age against the study rules.");
  const excluded = study.rules.find(g => g.operator === "NONE");
  if (excluded || template.children[0].history.length) {
    const row = family("Practice Elm");
    row.children = [{ ...template.children[0], history: excluded ? [excluded.studyIds[0]] : [] }];
  }
  const statuses = [
    "TBD",
    "Confirmed",
    "Confirmed",
    "Confirmed",
    "Rescheduling",
    "Cancelled",
    "Rejected",
    "No Show",
    "Interested",
    "Left a message",
    "Rescheduled",
    "Confirmed"
  ];
  statuses.forEach((status, index) => {
    const f = family("Practice " + names[index] + " " + (index + 1));
    f.children = [{ ...template.children[0], name: names[index] }];
    const when = [null, time(4, 10), time(5, 14), time(-2, 10)][index];
    w.visits.push({
      id: index + 1,
      familyId: f.id,
      child: 0,
      studyId: study.id,
      status,
      time: index === 11 ? time(-14, 10) : when || null,
      completed: index === 11
    });
  });
  const missed = family("Practice Birch");
  missed.children = [{ ...template.children[0], name: "Kai" }];
  w.visits.push({
    id: 13,
    child: 0,
    familyId: missed.id,
    studyId: study.id,
    status: "Confirmed",
    time: time(-1, 14)
  });
  const sibling = family("Practice Maple");
  const second = w.families.find(f => f.target && f.target !== study.id);
  if (!second) w.studies = [...studies, { ...study, id: -1, name: "Fictional sibling study" }];
  sibling.children = [
    { ...template.children[0], name: "Mia" },
    { ...(second || template).children[0], name: "Leo" }
  ];
  if (sibling.children[1].dob === sibling.children[0].dob) {
    const candidate = {
      ...sibling.children[1],
      dob: moment
        .tz(sibling.children[1].dob, zone)
        .subtract(2, "days")
        .format("YYYY-MM-DD")
    };
    if (!reason(candidate, studies.find(s => s.id === second?.target) || study, zone))
      sibling.children[1] = candidate;
  }
  w.siblingId = sibling.id;
  // One child who qualifies for at least two studies, booked in a single visit.
  const multi = family("Practice Juniper");
  multi.children = [{ ...template.children[0], name: "Nora" }];
  if (!w.studies.some(s => s.id !== study.id && !reason(multi.children[0], s, zone))) {
    w.studies = [...w.studies, { ...study, id: -2, name: "Fictional second study" }];
  }
  multi.notes.push("Parent prefers one trip. Book two studies Nora can do into the same visit.");
  w.multiId = multi.id;

  // Families whose records need maintenance, with the values the parent reports.
  const ago = days =>
    now
      .clone()
      .subtract(days, "days")
      .format("YYYY-MM-DD");
  function household(name, children, message) {
    const row = family(name);
    row.children = children.map(c => ({ traits: [], history: [], sex: "F", language: "English", ...c }));
    row.notes.push(message);
    return row;
  }
  const aspen = household(
    "Practice Aspen",
    [{ name: "June", dob: ago(500) }],
    "Parent called: they have a new phone number and email address."
  );
  const poplar = household(
    "Practice Poplar",
    [{ name: "Theo", dob: ago(900), sex: "M" }],
    "Parent emailed: there is a new baby in the family."
  );
  const alder = household(
    "Practice Alder",
    [{ name: "Mya", dob: ago(400) }],
    "Parent says the child's name and birth date are wrong in our records."
  );
  const linden = household(
    "Practice Linden",
    [
      { name: "Owen", dob: ago(600), sex: "", language: "" },
      { name: "Owen", dob: ago(600), sex: "M", history: [study.id] }
    ],
    "Owen appears twice. One entry is incomplete."
  );
  // The complete Owen record has the past visit, so it shows in the merge dialog.
  w.visits.push({
    id: w.visits.length + 1,
    familyId: linden.id,
    child: 1,
    studyId: study.id,
    staffId: staff[0]?.id,
    status: "Confirmed",
    time: time(-30, 10),
    completed: true
  });
  w.records = {
    contact: { familyId: aspen.id, phone: "5555550142", email: "aspen.new@example.invalid" },
    addchild: { familyId: poplar.id, name: "Lily", dob: ago(120), sex: "F" },
    fixchild: { familyId: alder.id, name: "Maya", dob: ago(430), sex: "F" },
    merge: { familyId: linden.id, keep: 1 }
  };
  template.notes.push("Last call went to voicemail. Parent asked for a callback about the study.");
  w.originals = {
    history: [...template.children[0].history],
    slots: w.slots,
    visits: w.visits.map(v => ({ ...v })),
    records: Object.fromEntries(
      recordCases.map(key => [key, JSON.parse(JSON.stringify(w.families[w.records[key].familyId - 1]))])
    )
  };
  return w;
}

function eligible(w, family, childIndex, study) {
  if (family.blocked) return "Do not contact";
  if (family.nextContact > moment.tz(w.zone).format("YYYY-MM-DD"))
    return "Contact paused until " + family.nextContact;
  if (
    w.visits.some(
      v =>
        v.familyId === family.id &&
        v.child === childIndex &&
        (v.studyId === study.id || v.more?.some(a => a.studyId === study.id))
    )
  )
    return "Already contacted";
  return reason(family.children[childIndex], study, w.zone);
}

function complete(w, key) {
  w.done[key] ||= new Date().toISOString();
}

function childRecord(name, date, language, zone) {
  const dob = moment.tz(date, "YYYY-MM-DD", true, zone);
  requireInput(
    typeof date === "string" && dob.isValid() && !dob.isAfter(moment()),
    "Enter a valid date of birth for each child."
  );
  return { name: text(name), dob: date, language: text(language), traits: [], history: [] };
}

function outcome(w, input) {
  const rule = Object.hasOwn(outcomes, input.scenario) && outcomes[input.scenario];
  requireInput(w.curriculum && rule && w.studyId, "Choose an available scenario.");
  const [id, status] = rule;
  const v = w.visits.find(v => v.id === id);
  const family = w.families.find(f => f.id === v.familyId);
  requireInput(
    input.status === status,
    "Review the parent's request and choose the outcome that matches its scope."
  );
  const note = text(input.note, 500);
  if (["defer", "complete", "missed"].includes(input.scenario)) {
    const date = moment.tz(input.date, "YYYY-MM-DD", true, w.zone);
    requireInput(
      typeof input.date === "string" && date.isValid() && date.isAfter(moment.tz(w.zone), "day"),
      "Choose a future follow-up date."
    );
    family.nextContact = input.date;
  }
  if (input.scenario === "withdraw") family.blocked = true;
  if (input.scenario === "complete") {
    v.completed = true;
    v.draft = text(input.draft, 1000);
    if (!family.children[0].history.includes(v.studyId)) family.children[0].history.push(v.studyId);
  } else v.status = status;
  family.notes = [note];
  complete(w, input.scenario);
}

// Keep earned credit while a single case is replayed.
function retry(w, key) {
  requireInput(
    w.curriculum && lessons.some(([id]) => id === key) && w.done[key],
    "Choose a completed scenario."
  );
  w.earned ||= {};
  w.earned[key] ||= w.done[key];
  delete w.done[key];
  if (key === "recruit") {
    const ids = w.visits.filter(v => v.recruited).map(v => v.familyId);
    w.visits = w.visits.filter(v => !v.recruited);
    for (const f of w.families.filter(f => ids.includes(f.id))) f.notes.pop();
  } else if (key === "siblings") {
    w.visits = w.visits.filter(v => v.familyId !== w.siblingId);
    const family = w.families.find(f => f.id === w.siblingId);
    delete family.confirmation;
    delete family.assignments;
    delete family.note;
    delete family.draft;
    family.notes = [];
  } else if (key === "multistudy") {
    w.visits = w.visits.filter(v => v.familyId !== w.multiId);
  } else if (recordCases.includes(key)) {
    const original = w.originals.records[key];
    w.families[original.id - 1] = JSON.parse(JSON.stringify(original));
    const theirs = v => v.familyId === original.id;
    w.visits = [...w.visits.filter(v => !theirs(v)), ...w.originals.visits.filter(theirs).map(v => ({ ...v }))];
  } else if (key === "family") {
    w.families = w.families.filter(f => f.id !== w.registeredId);
    delete w.registeredId;
  } else if (key === "move") {
    // Keep the current booking and its calendar event as the starting point.
    delete w.visits[1].reason;
  } else if (key === "confirm") {
    w.visits[0] = { ...w.originals.visits[0] };
    w.slots = [...w.originals.slots];
    delete w.response;
    delete w.offerResult;
    delete w.done.offer;
    w.warning = false;
    w.conflict = false;
  } else {
    const [id] = outcomes[key];
    const v = (w.visits[id - 1] = { ...w.originals.visits[id - 1] });
    const f = w.families.find(f => f.id === v.familyId);
    f.notes = [];
    f.blocked = false;
    delete f.nextContact;
    delete f.note;
    delete f.draft;
    delete f.nextNote;
    if (key === "complete") f.children[0].history = [...w.originals.history];
  }
}

function edit(w, input) {
  const f = w.families.find(row => row.id === input.familyId);
  switch (input.action) {
    case "outcome":
      return outcome(w, input);
    case "note":
      requireInput(f, "Select a practice family.");
      f.notes.push(text(input.note, 2000));
      if (f.id === 1) complete(w, "history");
      break;
    case "family": {
      const name = text(input.name);
      const children = [childRecord(input.childName, input.dob, input.language, w.zone)];
      const record = { name, children, notes: [], blocked: false };
      if (w.curriculum) {
        const normalized = name.toLowerCase();
        requireInput(
          text(input.search).toLowerCase() === normalized,
          "Search for this parent before registering."
        );
        requireInput(
          !w.families.some(f => f.id !== w.registeredId && f.name.toLowerCase() === normalized),
          "This parent already has a record."
        );
        children.push(childRecord(input.secondName, input.secondDob, input.secondLanguage, w.zone));
        requireInput(
          children[0].name.toLowerCase() !== children[1].name.toLowerCase(),
          "Enter both siblings' names."
        );
        requireInput(input.preference === "Email", "Check how the parent wants to be contacted.");
        record.preference = input.preference;
        record.notes = [text(input.note, 500)];
        w.registeredId ||= w.families.length + 1;
      }
      const id = w.curriculum ? w.registeredId : w.families.length + 1;
      w.families[id - 1] = { ...record, id };
      complete(w, "family");
      break;
    }
    case "recruit": {
      const study = w.studies.find(s => s.id === input.studyId);
      requireInput(
        study && f && Number.isInteger(input.child) && f.children[input.child],
        "Select a study and child."
      );
      if (w.curriculum) {
        requireInput(f.target === study.id, "Choose the practice family named for this study.");
        f.notes.push(text(input.note, 500));
      }
      const issue = eligible(w, f, input.child, study);
      requireInput(!issue, issue);
      w.visits.push({
        id: Math.max(0, ...w.visits.map(v => v.id)) + 1,
        recruited: true,
        familyId: f.id,
        child: input.child,
        studyId: study.id,
        status: "TBD",
        time: null
      });
      if (study.id === f.target) complete(w, "recruit");
      break;
    }
    default:
      requireInput(false, "Unknown practice action.");
  }
}

function view(w) {
  const { resources, pending, originals, ...data } = w;
  return {
    ...data,
    ...(w.curriculum
      ? {
          lessons: casesFor(w),
          outcomes: Object.fromEntries(Object.entries(outcomes).map(([key, [id]]) => [key, id]))
        }
      : {}),
    families: w.families.map(f => ({
      ...f,
      children: f.children.map((child, i) => ({
        ...child,
        eligibility: Object.fromEntries(w.studies.map(s => [s.id, eligible(w, f, i, s)]))
      }))
    }))
  };
}

module.exports = { retry, eligible, requireInput, text, catalog, seed, edit, complete, view };
