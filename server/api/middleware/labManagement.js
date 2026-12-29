const asyncHandler = require("express-async-handler");
const db = require("../models/DRDB");
const { PERSONNEL_ROLES } = require("../services/personnelHistoryService");
const { validateParticipationGroups } = require("../utils/participationRules");

const validId = value => ["string", "number"].includes(typeof value) &&
  /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
const juniorRoles = ["RA", "Undergrad"];

async function heldAdminRole(id) {
  return db.personnelHistory.findOne({ where: {
    FK_Personnel: id, Role: "Admin", EventType: ["joined", "role_changed"],
  }, attributes: ["id"] });
}

async function owns(model, id, lab) {
  if (!validId(id)) return false;
  const row = await model.findByPk(Number(id), { attributes: ["FK_Lab"] });
  return row?.FK_Lab === lab;
}

async function localReferences(model, ids, lab) {
  if (!Array.isArray(ids) || !ids.every(validId)) return false;
  const unique = [...new Set(ids.map(Number))];
  return !unique.length || await model.count({ where: { id: unique, FK_Lab: lab } }) === unique.length;
}

async function studyReferences(body, lab) {
  if (body.FK_Personnel != null && !await owns(db.personnel, body.FK_Personnel, lab)) return false;
  if (body.FK_TestingRoom != null && !await owns(db.testingRoom, body.FK_TestingRoom, lab)) return false;
  const groups = body.ParticipationRules ?? [];
  if (!validateParticipationGroups(groups)) return false;
  const ids = [body.PrerequisiteIds ?? [], body.ExclusionIds ?? [], ...groups.map(g => g.studyIds)];
  return ids.every(Array.isArray) && localReferences(db.study, ids.flat(), lab);
}

// Authorize against the actor's live membership. Never derive scope from a form.
module.exports = action => asyncHandler(async (req, res, next) => {
  const { role, lab } = req.userData;
  if (role === "Admin") return next();
  const deny = () => res.status(403).json({ message: "This action requires management access to the selected lab." });
  const supervisor = ["GradStudent", "PostDoc"].includes(role);
  const personnelWrite = supervisor && ["signup", "batch", "member"].includes(action);
  const studyEditorWrite = supervisor && req.method === "POST" &&
    ["studyCreate", "study", "experimenters", "studies"].includes(action);
  if (!validId(lab) || (!studyEditorWrite && !personnelWrite && !["PI", "Lab manager"].includes(role))) return deny();
  const body = req.body || {};
  const matches = value => validId(value) && Number(value) === lab;
  if ([body.lab, body.FK_Lab, req.query.lab].some(value => value !== undefined && !matches(value))) return deny();
  req.labScope = lab;
  req.managedRoles = supervisor ? juniorRoles : [...PERSONNEL_ROLES].filter(value => value !== "Admin");
  const localRole = value => req.managedRoles.includes(value);
  switch (action) {
    case "lab":
      if (body.id != null && !matches(body.id)) return deny();
      delete body.id;
      body.lab = lab;
      break;
    case "google":
      if (req.method !== "GET") body.lab = lab;
      break;
    case "signup":
    case "batch": {
      const people = action === "batch" ? body.newUsers : [body];
      if (!Array.isArray(people) || !people.length) return deny();
      for (const person of people) {
        if (!person || person.id != null || !localRole(person.Role) || typeof person.Email !== "string" ||
            !person.Email.trim() || (person.FK_Lab !== undefined && !matches(person.FK_Lab))) return deny();
        person.FK_Lab = lab;
      }
      // Check the whole batch before creating accounts or sending welcome emails.
      const existing = await db.personnel.findAll({
        where: { Email: people.map(person => person.Email) },
        attributes: ["id", "FK_Lab", "Role"],
      });
      for (const account of existing) {
        if (account.FK_Lab !== lab || !localRole(account.Role) || await heldAdminRole(account.id)) return deny();
      }
      body.lab = lab;
      break;
    }
    case "member": {
      const id = req.params.id ?? (req.method === "DELETE" ? req.query.id : body.id);
      if (!validId(id) || (body.Role != null && !localRole(body.Role))) return deny();
      const target = await db.personnel.findByPk(Number(id), { attributes: ["FK_Lab", "Role"] });
      if (target?.FK_Lab !== lab || !localRole(target.Role)) return deny();
      // Removing or backdating a role entry can otherwise reinstate an old Admin grant.
      if (await heldAdminRole(Number(id))) return deny();
      break;
    }
    case "studyCreate":
    case "study": {
      if (action === "studyCreate") {
        if (body.id != null) return deny();
        body.FK_Lab = lab;
      } else if (!await owns(db.study, req.method === "DELETE" ? req.query.id : body.id, lab)) return deny();
      if (!await studyReferences(body, lab)) return deny();
      break;
    }
    case "roomCreate":
      if (body.id != null) return deny();
      body.FK_Lab = lab;
      break;
    case "room": {
      let room = req.method === "DELETE" ? req.query.testingRoomInfo : body;
      if (typeof room === "string") {
        try { room = JSON.parse(room); } catch { return deny(); }
      }
      if (!await owns(db.testingRoom, room?.id, lab)) return deny();
      break;
    }
    case "experimenters":
    case "studies": {
      const byStudy = action === "experimenters";
      const rows = body[action];
      if (!Array.isArray(rows)) return deny();
      const anchor = byStudy ? "FK_Study" : "FK_Experimenter";
      const other = byStudy ? "FK_Experimenter" : "FK_Study";
      const id = body[byStudy ? "studyId" : "personnelId"] ?? rows[0]?.[anchor];
      if (!await owns(byStudy ? db.study : db.personnel, id, lab) ||
          rows.some(row => !row || (row[anchor] != null && (!validId(row[anchor]) || Number(row[anchor]) !== Number(id)))) ||
          !await localReferences(byStudy ? db.personnel : db.study, rows.map(row => row[other]), lab)) return deny();
      break;
    }
    default: return deny();
  }
  next();
});
