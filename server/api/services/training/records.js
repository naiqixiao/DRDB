// Translate individual saves from the ordinary DRDB screens into private workspace changes.
const moment = require("moment-timezone");
const { requireInput, text, complete, edit } = require("./scenarios");
const { siblings, multistudy } = require("./booking");

function record(w, input) {
  requireInput(w.curriculum, "Start a new training session to use these screens.");
  const { op, familyId } = input;
  if (op === "register") {
    const name = text(input.name);
    requireInput(!w.registeredId, "Continue adding children to the family you registered.");
    requireInput(
      !w.families.some(f => f.name.toLowerCase() === name.toLowerCase()),
      "This caregiver already has a record."
    );
    requireInput(
      text(input.search).toLowerCase() === name.toLowerCase(),
      "Search for this caregiver by name first."
    );
    w.registeredId = w.families.length + 1;
    w.families.push({ id: w.registeredId, name, children: [], notes: [], blocked: false });
  }
  const f = w.families.find(f => f.id === (op === "register" ? w.registeredId : familyId));
  requireInput(f, "Select a practice family.");
  const visit = id => w.visits.find(v => v.id === id && v.familyId === f.id);
  const note = () => text(input.note, 2000);
  switch (op) {
    case "register":
    case "details":
      if (f.id === w.records?.contact.familyId) {
        const want = w.records.contact;
        if (input.phone) f.phone = text(input.phone);
        if (input.email) f.email = text(input.email);
        if (f.phone === want.phone && f.email?.toLowerCase() === want.email) complete(w, "contact");
      }
      if (f.id === w.registeredId) {
        for (const key of ["email", "language", "phone", "name"]) if (input[key]) f[key] = text(input[key]);
        if (input.email) f.preference = "Email";
      }
      if (typeof input.note === "string") f.note = input.note.trim() ? note() : "";
      if (input.blocked) {
        requireInput(visit(5), "Review the family's request before stopping contact.");
        edit(w, {
          action: "outcome",
          scenario: "withdraw",
          status: "Do not contact",
          note: input.reason || f.note || f.notes.at(-1)
        });
      }
      if (input.date) {
        const d = moment.tz(input.date, "YYYY-MM-DD", true, w.zone);
        requireInput(d.isValid(), "Enter a valid next contact date.");
        f.nextContact = input.date;
        if (input.reason) f.nextNote = text(input.reason, 2000);
      }
      break;
    case "child": {
      const registering = f.id === w.registeredId;
      const adding = f.id === w.records?.addchild.familyId;
      const fixing = f.id === w.records?.fixchild.familyId;
      requireInput(registering || adding || fixing, "This family's children need no changes.");
      requireInput(typeof input.dob === "string", "Enter a date of birth.");
      const dob = moment.tz(input.dob, "YYYY-MM-DD", true, w.zone);
      requireInput(dob.isValid() && !dob.isAfter(moment()), "Check the child's date of birth.");
      const i = input.child ?? f.children.length;
      if (registering) {
        requireInput(
          Number.isInteger(i) && i >= 0 && i <= f.children.length && i < 2,
          "Register two children."
        );
      } else if (adding) {
        requireInput(i === 1, "Add the new baby as a second child.");
      } else {
        requireInput(i === 0, "Edit the existing child's record.");
      }
      const name = text(input.name);
      requireInput(
        !f.children.some((c, j) => i !== j && c.name.toLowerCase() === name.toLowerCase()),
        "Check the sibling's name."
      );
      const current = f.children[i];
      f.children[i] = {
        traits: [],
        history: [],
        ...current,
        name,
        dob: input.dob,
        sex: ["F", "M"].includes(input.sex) ? input.sex : "",
        language: input.language ? text(input.language) : current?.language || ""
      };
      for (const key of ["addchild", "fixchild"]) {
        const want = w.records?.[key];
        if (
          want?.familyId === f.id &&
          name.toLowerCase() === want.name.toLowerCase() &&
          input.dob === want.dob &&
          input.sex === want.sex
        ) {
          complete(w, key);
        }
      }
      break;
    }
    case "merge": {
      const want = w.records?.merge;
      requireInput(f.id === want?.familyId && f.children.length === 2, "There is no duplicate to merge here.");
      requireInput(input.keep === want.keep, "Choose the child record with sex and participation history as the master, then try again.");
      const [kept, removed] = [f.children[input.keep], f.children[1 - input.keep]];
      kept.history = [...new Set([...kept.history, ...removed.history])];
      f.children = [kept];
      for (const v of w.visits) if (v.familyId === f.id) v.child = 0;
      complete(w, "merge");
      break;
    }
    case "conversation":
      f.notes.push(note());
      break;
    case "defer":
      requireInput(visit(10), "Defer the follow-up for the family that is away.");
      edit(w, {
        action: "outcome",
        scenario: "defer",
        status: "Follow up later",
        date: input.date,
        note: note()
      });
      break;
    case "decline":
      requireInput(visit(9), "Check which family declined this invitation.");
      edit(w, {
        action: "outcome",
        scenario: "decline",
        status: "Rejected",
        note: input.note || f.notes.at(-1)
      });
      break;
    case "attended":
      requireInput(visit(4), "Check which child attended.");
      visit(4).completed = true;
      if (!f.children[0].history.includes(visit(4).studyId)) f.children[0].history.push(visit(4).studyId);
      break;
    case "missed":
      requireInput(visit(13), "Check which family missed the visit.");
      visit(13).status = "No Show";
      if (input.note) f.note = note();
      break;
    case "draft":
      f.draft = note();
      break;
    case "sibling": {
      requireInput(f.id === w.siblingId && [0, 1].includes(input.child), "Schedule Mia and Leo separately.");
      const study = w.studies.find(s => s.id === input.studyId);
      requireInput(study, "Choose an eligible study.");
      const pair = (f.assignments ||= [null, null]);
      pair[input.child] = { studyId: input.studyId, staffId: input.staffId, time: input.time };
      // Validate the first booking with the same room and staff rules as the pair.
      siblings(w, { assignments: pair, draft: input.note || f.draft || f.note || f.notes.at(-1) }, true);
      break;
    }
    case "multistudy":
      requireInput(f.id === w.multiId, "Book both studies for the child in this case.");
      multistudy(w, input);
      break;
    default:
      requireInput(false, "This operation is unavailable in training.");
  }
  if (
    f.id === w.registeredId &&
    f.children.length === 2 &&
    f.email &&
    f.language &&
    (f.note || f.notes.length)
  )
    complete(w, "family");
  const future = f.nextContact > moment.tz(w.zone).format("YYYY-MM-DD");
  if (visit(4)?.completed && future && (f.draft || f.notes.length || f.note)) complete(w, "complete");
  if (visit(13)?.status === "No Show" && future && (f.notes.length || f.note)) complete(w, "missed");
  if (f.id === w.siblingId && f.assignments?.every(Boolean) && (f.note || f.notes.length || f.draft)) {
    f.confirmation = f.note || f.notes.at(-1) || f.draft;
    complete(w, "siblings");
  }
}
module.exports = { record };
