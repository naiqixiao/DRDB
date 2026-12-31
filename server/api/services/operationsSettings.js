const model = require("../models/DRDB");

const parkingDefaults = { parkingEnabled: true, parkingOnLogin: true, parkingSpots: 3 };
const idleOptions = [5, 10, 15, 30, 45, 60, 120];
const KEYS = {
  sessionIdleMinutes: "SessionIdleMinutes",
  parkingEnabled: "ParkingEnabled",
  parkingOnLogin: "ParkingOnLogin",
  parkingSpots: "ParkingSpots",
  parkingHiddenLabIds: "ParkingHiddenLabs",
  parkingExcludedLabIds: "ParkingExcludedLabs",
  familyEmailTrackingLabIds: "FamilyEmailTrackingLabs",
  personnelAutoRetireInactiveDays: "PersonnelAutoRetireInactiveDays",
};
const normalize = key => key.normalize("NFKD").replace(/\p{Mark}/gu, "").trim().toLowerCase();
const reserved = new Set(Object.values(KEYS).map(normalize));
const isReserved = key => typeof key === "string" && reserved.has(normalize(key));

async function read(key) {
  const table = model.systemSetting || model.sequelize?.models?.SystemSetting;
  if (!table) return null;
  const row = await table.findOne({ where: { SettingKey: key } });
  if (!row) return null;
  if (row.SettingValue == null) throw new Error("Missing value for " + key);
  return row.SettingValue;
}

const validIds = ids => Array.isArray(ids) && new Set(ids).size === ids.length &&
  ids.every(id => Number.isSafeInteger(id) && id > 0);

function parseLabIdList(raw) {
  try {
    const ids = JSON.parse(raw);
    return validIds(ids) ? ids : null;
  } catch { return null; }
}

function parseDays(value) {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : null;
}

async function readIds(key, defaults) {
  const raw = await read(key);
  if (raw === null) return defaults();
  const ids = parseLabIdList(raw);
  if (!ids) throw new Error("Invalid lab list for " + key);
  return ids;
}

function parking(labs) {
  return readIds(KEYS.parkingExcludedLabIds, () => {
    const names = new Set((process.env.PARKING_EXCLUDED_LABS || "").split(",")
      .map(n => n.trim().toLowerCase()).filter(Boolean));
    return labs.filter(lab => names.has(String(lab.LabName || "").trim().toLowerCase())).map(lab => lab.id);
  });
}

function tracking() {
  return readIds(KEYS.familyEmailTrackingLabIds, () => [...new Set(
    (process.env.FAMILY_EMAIL_TRACKING_LABS || "").split(",").map(Number)
      .filter(id => Number.isSafeInteger(id) && id > 0)
  )]);
}

// Consumers can continue conservatively. The editor and retirement job must
// surface errors instead of mistaking a failed read for an absent setting.
async function safeList(load, warning) {
  try { return await load(); }
  catch { console.warn(warning); return []; }
}

async function getAutoRetireInactiveDays() {
  const raw = await read(KEYS.personnelAutoRetireInactiveDays);
  const days = Number(raw ?? process.env.PERSONNEL_AUTO_RETIRE_INACTIVE_DAYS);
  if (Number.isInteger(days) && days > 0 && (raw === null || days <= 3650)) return days;
  if (raw !== null) throw new Error("Invalid retirement threshold. Skipping automatic retirement.");
  return 180;
}

function validParkingValue(key, value) {
  return key === "parkingSpots" ? Number.isSafeInteger(value) && value > 0 : typeof value === "boolean";
}

async function getParkingSettings() {
  return Object.fromEntries(await Promise.all(Object.entries(parkingDefaults).map(async ([key, fallback]) => {
    const raw = await read(KEYS[key]);
    const value = raw === null ? fallback : JSON.parse(raw);
    if (!validParkingValue(key, value)) throw new Error("Invalid " + key);
    return [key, value];
  })));
}

const getParkingHiddenLabIds = () => readIds(KEYS.parkingHiddenLabIds, () => []);

async function getSessionIdleMinutes() {
  const minutes = Number((await read(KEYS.sessionIdleMinutes)) ?? 15);
  if (!idleOptions.includes(minutes)) throw new Error("Invalid session timeout.");
  return minutes;
}

async function getEffective() {
  const labs = await model.lab.findAll({ attributes: ["id", "LabName"], order: [["LabName", "ASC"]] });
  const [settings, parkingHiddenLabIds, parkingExcludedLabIds, familyEmailTrackingLabIds, personnelAutoRetireInactiveDays] =
    await Promise.all([getParkingSettings(), getParkingHiddenLabIds(), parking(labs), tracking(), getAutoRetireInactiveDays()]);
  return { labs, sessionIdleMinutes: await getSessionIdleMinutes(), ...settings, parkingHiddenLabIds, parkingExcludedLabIds, familyEmailTrackingLabIds, personnelAutoRetireInactiveDays };
}

async function save(changes) {
  const invalid = () => { throw Object.assign(new Error("Invalid operations settings."), { status: 400 }); };
  if (!changes || typeof changes !== "object" || Array.isArray(changes) || !Object.keys(changes).length) invalid();
  const entries = Object.entries(changes);
  for (const [key, value] of entries) {
    if (!Object.hasOwn(KEYS, key)) invalid();
    if (key === "sessionIdleMinutes") {
      if (!idleOptions.includes(value)) invalid();
    } else if (Object.hasOwn(parkingDefaults, key)) {
      if (!validParkingValue(key, value)) invalid();
    } else if (key === "personnelAutoRetireInactiveDays") {
      if (typeof value !== "number" || parseDays(value) === null) invalid();
    } else if (!validIds(value)) invalid();
  }
  await model.sequelize.transaction(async transaction => {
    const ids = entries.flatMap(([, value]) => Array.isArray(value) ? value : []);
    if (ids.length) {
      const labs = await model.lab.findAll({ attributes: ["id"], where: { id: [...new Set(ids)] }, transaction });
      if (labs.length !== new Set(ids).size) invalid();
    }
    for (const [key, value] of entries) {
      await model.systemSetting.upsert({ SettingKey: KEYS[key], SettingValue: JSON.stringify(value) }, { transaction });
    }
  });
}

module.exports = {
  getSessionIdleMinutes,
  getParkingSettings, getParkingHiddenLabIds,
  parseLabIdList, parseDays, isReserved, getEffective, save, getAutoRetireInactiveDays,
  getParkingExcludedLabIds: labs => safeList(() => parking(labs), "Parking settings unavailable. Counting every lab."),
  getFamilyEmailTrackingLabIds: () => safeList(tracking, "Email settings unavailable. Tracking paused."),
};
