const model = require("../models/DRDB");
const { METHODS } = require("../services/communication/contactMethod");
const asyncHandler = require("express-async-handler");
const { reloadAllJobs } = require("../../jobs/scheduler");
const { Op } = require("sequelize");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const reengagement = require("../services/reengagementService");
const { isLoginOnBreak } = require("../services/holidayMode");
const emailBranding = require("../services/emailBrandingService");
const operationsSettings = require("../services/operationsSettings");

const BRANDING_DEFAULTS = {
  appTitle: "DRDB - Developmental Research Database",
  loginHeading: "DRDB",
  loginSubheading: "Developmental Research Database System",
  logoUrl: "/logo.png",
  faviconUrl: "/favicon.svg",
};

const BRANDING_SETTING_KEYS = {
  APP_TITLE: "BrandingAppTitle",
  LOGIN_HEADING: "BrandingLoginHeading",
  LOGIN_SUBHEADING: "BrandingLoginSubheading",
  LOGO_URL: "BrandingLogoUrl",
  FAVICON_URL: "BrandingFaviconUrl",
};

const BRANDING_UPLOAD_DIR = path.join(__dirname, "..", "uploads", "branding");
const BRANDING_ASSET_CLEANUP_GRACE_MS = 10 * 60 * 1000;

const ROLE_CAN_MANAGE_LAB_BRANDING = new Set(["Admin", "PI", "Lab manager"]);

function parsePositiveInt(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function getLabBrandingSettingKey(labId) {
  return `LabBranding_${labId}`;
}

function sanitizeText(value, fallback, maxLength = 120) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, maxLength) : fallback;
}

function sanitizeAssetUrl(value, fallback) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return fallback;

  if (text.startsWith("/") || /^https?:\/\//i.test(text)) {
    return text;
  }

  return fallback;
}

function resolveBrandingAssetUrl(value, fallback) {
  const sanitized = sanitizeAssetUrl(value, fallback);
  const fileName = extractAssetFileName(sanitized);
  if (!fileName) return sanitized;

  const filePath = path.join(BRANDING_UPLOAD_DIR, fileName);
  return fs.existsSync(filePath) ? sanitized : fallback;
}

function buildBrandingFromSettingMap(settingMap) {
  return {
    appTitle: sanitizeText(
      settingMap[BRANDING_SETTING_KEYS.APP_TITLE],
      BRANDING_DEFAULTS.appTitle,
      120
    ),
    loginHeading: sanitizeText(
      settingMap[BRANDING_SETTING_KEYS.LOGIN_HEADING],
      BRANDING_DEFAULTS.loginHeading,
      80
    ),
    loginSubheading: sanitizeText(
      settingMap[BRANDING_SETTING_KEYS.LOGIN_SUBHEADING],
      BRANDING_DEFAULTS.loginSubheading,
      200
    ),
    logoUrl: resolveBrandingAssetUrl(
      settingMap[BRANDING_SETTING_KEYS.LOGO_URL],
      BRANDING_DEFAULTS.logoUrl
    ),
    faviconUrl: resolveBrandingAssetUrl(
      settingMap[BRANDING_SETTING_KEYS.FAVICON_URL],
      BRANDING_DEFAULTS.faviconUrl
    ),
  };
}

function parseLabBrandingOverride(rawValue) {
  if (!rawValue) return null;

  try {
    const parsed = JSON.parse(rawValue);
    if (!parsed || parsed.enabled !== true) return null;

    return {
      appTitle: typeof parsed.appTitle === "string" ? parsed.appTitle : null,
      loginHeading: typeof parsed.loginHeading === "string" ? parsed.loginHeading : null,
      loginSubheading:
        typeof parsed.loginSubheading === "string" ? parsed.loginSubheading : null,
      logoUrl: typeof parsed.logoUrl === "string" ? parsed.logoUrl : null,
      faviconUrl: typeof parsed.faviconUrl === "string" ? parsed.faviconUrl : null,
    };
  } catch (error) {
    return null;
  }
}

function ensureBrandingUploadDir() {
  if (!fs.existsSync(BRANDING_UPLOAD_DIR)) {
    fs.mkdirSync(BRANDING_UPLOAD_DIR, { recursive: true });
  }
}

function extractAssetFileName(assetUrl) {
  if (typeof assetUrl !== "string" || !assetUrl.trim()) return null;
  const marker = "/api/systemSetting/branding-assets/";

  let normalizedPath = assetUrl.trim();
  if (/^https?:\/\//i.test(normalizedPath)) {
    try {
      normalizedPath = new URL(normalizedPath).pathname;
    } catch (error) {
      return null;
    }
  }

  const markerIndex = normalizedPath.indexOf(marker);
  if (markerIndex < 0) return null;

  const relativePart = normalizedPath.slice(markerIndex + marker.length);
  const fileName = path.basename(relativePart);
  return fileName || null;
}

function collectReferencedBrandingFiles(rows) {
  const referenced = new Set();

  rows.forEach((row) => {
    if (!row?.SettingKey) return;

    if (
      row.SettingKey === BRANDING_SETTING_KEYS.LOGO_URL ||
      row.SettingKey === BRANDING_SETTING_KEYS.FAVICON_URL
    ) {
      const directFile = extractAssetFileName(row.SettingValue);
      if (directFile) referenced.add(directFile);
      return;
    }

    if (row.SettingKey.startsWith("LabBranding_") || row.SettingKey.startsWith("LabEmailBranding_")) {
      try {
        const parsed = JSON.parse(row.SettingValue || "{}");
        const logoFile = extractAssetFileName(parsed.logoUrl);
        const faviconFile = extractAssetFileName(parsed.faviconUrl);
        if (logoFile) referenced.add(logoFile);
        if (faviconFile) referenced.add(faviconFile);
      } catch (error) {
        // Ignore malformed rows and continue cleanup safely.
      }
    }
  });

  return referenced;
}

async function cleanupUnusedBrandingAssets() {
  ensureBrandingUploadDir();

  const relevantRows = await model.systemSetting.findAll({
    where: {
      [Op.or]: [
        { SettingKey: BRANDING_SETTING_KEYS.LOGO_URL },
        { SettingKey: BRANDING_SETTING_KEYS.FAVICON_URL },
        { SettingKey: { [Op.like]: "LabBranding_%" } },
        { SettingKey: { [Op.like]: "LabEmailBranding_%" } },
      ],
    },
  });

  const referenced = collectReferencedBrandingFiles(relevantRows);
  const allFiles = fs.readdirSync(BRANDING_UPLOAD_DIR);

  allFiles.forEach((fileName) => {
    const fullPath = path.join(BRANDING_UPLOAD_DIR, fileName);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return;
    const isFreshUpload = Date.now() - stat.mtimeMs < BRANDING_ASSET_CLEANUP_GRACE_MS;
    if (!referenced.has(fileName)) {
      if (isFreshUpload) return;
      fs.unlinkSync(fullPath);
    }
  });
}

function decodeBase64Image(payload) {
  if (typeof payload !== "string" || !payload.trim()) return null;

  const input = payload.trim();
  const dataUrlMatch = input.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);

  let mimeType = null;
  let base64Data = input;
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    base64Data = dataUrlMatch[2];
  }

  let buffer;
  try {
    buffer = Buffer.from(base64Data, "base64");
  } catch (error) {
    return null;
  }

  if (!buffer || !buffer.length) return null;
  if (buffer.length > 2 * 1024 * 1024) return null; // 2MB cap

  return { mimeType, buffer };
}

function resolveExtension(mimeType, fallbackName = "") {
  const byMime = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/x-icon": "ico",
    "image/vnd.microsoft.icon": "ico",
  };

  if (mimeType && byMime[mimeType]) return byMime[mimeType];

  const ext = (fallbackName.split(".").pop() || "").toLowerCase();
  const allowed = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"]);
  if (!allowed.has(ext)) return "png";
  return ext === "jpeg" ? "jpg" : ext;
}

async function canWriteBranding(req, scope, labId) {
  const requesterId = req?.userData?.id;
  if (!requesterId) return false;

  const requester = await model.personnel.findOne({ where: { id: requesterId } });
  if (!requester || requester.Retired) return false;

  if (requester.Role === "Admin") return true;
  if (scope !== "lab") return false;

  return (
    ROLE_CAN_MANAGE_LAB_BRANDING.has(requester.Role) &&
    Number(requester.FK_Lab) === Number(labId)
  );
}

// Get all system settings (or specific one)
exports.getSettings = asyncHandler(async (req, res) => {
  const { key } = req.query;
  const where = { SettingKey: { [Op.notLike]: "OpeningHistory_%", ...(key ? { [Op.eq]: key } : {}) } };
  
  const rows = await model.systemSetting.findAll({ where });
  const settings = rows.filter(row => !operationsSettings.isReserved(row.SettingKey));
  
  if (key && settings.length === 0) {
    return res.status(200).json(null);
  }
  
  res.status(200).json(key ? settings[0] : settings);
});

// Public branding settings (no auth): safe, read-only subset for login screen + browser title/icon.
exports.getPublicBranding = asyncHandler(async (req, res) => {
  const brandingKeys = Object.values(BRANDING_SETTING_KEYS);
  const rows = await model.systemSetting.findAll({
    where: { SettingKey: { [Op.in]: brandingKeys } },
  });

  const settingMap = {};
  rows.forEach((row) => {
    settingMap[row.SettingKey] = row.SettingValue;
  });

  const requestedLabId = parsePositiveInt(req.query.labId);
  const globalBranding = buildBrandingFromSettingMap(settingMap);
  try {
    globalBranding.holidayMode = await isLoginOnBreak(requestedLabId);
  } catch (error) {
    console.error("Could not load login holiday mode:", error.message);
    globalBranding.holidayMode = false;
  }

  if (!requestedLabId) {
    return res.status(200).json(globalBranding);
  }

  const labBrandingSetting = await model.systemSetting.findOne({
    where: { SettingKey: getLabBrandingSettingKey(requestedLabId) },
  });

  const labOverride = parseLabBrandingOverride(labBrandingSetting?.SettingValue);
  if (!labOverride) {
    return res.status(200).json(globalBranding);
  }

  const mergedBranding = {
    // Keep browser tab title global so refresh always reflects BrandingAppTitle.
    appTitle: globalBranding.appTitle,
    loginHeading: sanitizeText(labOverride.loginHeading, globalBranding.loginHeading, 80),
    loginSubheading: sanitizeText(
      labOverride.loginSubheading,
      globalBranding.loginSubheading,
      200
    ),
    logoUrl: resolveBrandingAssetUrl(labOverride.logoUrl, globalBranding.logoUrl),
    faviconUrl: resolveBrandingAssetUrl(labOverride.faviconUrl, globalBranding.faviconUrl),
  };

  return res.status(200).json({
    ...mergedBranding,
    holidayMode: globalBranding.holidayMode,
  });
});

exports.getBrandingAsset = asyncHandler(async (req, res) => {
  const fileName = path.basename(req.params.fileName || "");
  if (!fileName) {
    return res.status(404).json({ message: "Asset not found." });
  }

  const filePath = path.join(BRANDING_UPLOAD_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ message: "Asset not found." });
  }

  return res.sendFile(filePath);
});

exports.uploadBrandingAsset = asyncHandler(async (req, res) => {
  const { assetType, scope = "global", labId, fileName = "", fileContentBase64 } = req.body || {};

  if (!["logo", "favicon", "email-logo"].includes(assetType)) {
    return res.status(400).json({ message: "assetType must be logo, favicon, or email-logo." });
  }

  if (!["global", "lab"].includes(scope)) {
    return res.status(400).json({ message: "scope must be 'global' or 'lab'." });
  }

  const targetLabId = scope === "lab" ? parsePositiveInt(labId) : null;
  if (scope === "lab" && !targetLabId) {
    return res.status(400).json({ message: "A valid labId is required for lab scope." });
  }

  const permitted = await canWriteBranding(req, scope, targetLabId);
  if (!permitted) {
    return res.status(403).json({ message: "You do not have permission to update branding assets." });
  }

  const decoded = decodeBase64Image(fileContentBase64);
  if (!decoded) {
    return res.status(400).json({ message: "Invalid image payload. Upload a base64 image <= 2MB." });
  }

  if (assetType === "email-logo" && scope !== "lab") {
    return res.status(400).json({ message: "Email logos must belong to a lab." });
  }
  let extension = resolveExtension(decoded.mimeType, fileName);
  if (assetType === "email-logo") {
    const png = decoded.mimeType === "image/png" && decoded.buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpeg = decoded.mimeType === "image/jpeg" && decoded.buffer[0] === 255 && decoded.buffer[1] === 216 && decoded.buffer[2] === 255;
    if (!png && !jpeg) return res.status(400).json({ message: "Please upload a PNG or JPEG logo (up to 2 MB)." });
    extension = png ? "png" : "jpg";
  }
  ensureBrandingUploadDir();

  const scopePart = scope === "lab" ? `lab-${targetLabId}` : "global";
  const generatedName = `${scopePart}-${assetType}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${extension}`;
  const fullPath = path.join(BRANDING_UPLOAD_DIR, generatedName);

  fs.writeFileSync(fullPath, decoded.buffer);

  const assetUrl = `/api/systemSetting/branding-assets/${generatedName}`;
  return res.status(200).json({ assetUrl });
});

const audit = require("../services/settingsAudit");

async function isAdminRequester(req) {
  const user = await model.personnel.findByPk(req.userData?.id, { attributes: ["Role", "Active", "Retired"] });
  return Boolean(user?.Active && !user.Retired && user.Role === "Admin");
}

exports.getOperationsSettings = asyncHandler(async (req, res) => {
  if (!await isAdminRequester(req)) return res.sendStatus(403);
  res.json(await operationsSettings.getEffective());
});

exports.saveOperationsSettings = asyncHandler(async (req, res) => {
  if (!await isAdminRequester(req)) return res.sendStatus(403);
  try {
    await operationsSettings.save(req.body);
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ message: "Check the lab selections and retirement period." });
    throw error;
  }
  await audit(req.userData.id, "updated operations", Object.keys(req.body));
  res.sendStatus(204);
});

exports.updateSetting = asyncHandler(async (req, res) => {
  const { SettingKey } = req.body;
  let { SettingValue } = req.body;

  if (typeof SettingKey !== "string" || !SettingKey) {
    return res.status(400).json({ message: "SettingKey is required." });
  }

  if (operationsSettings.isReserved(SettingKey)) return res.sendStatus(403);

  const approvalPrefix = "LabReengagementApproval_";
  const normalizedKey = SettingKey.normalize("NFKD").replace(/\p{Mark}/gu, "").trim().toLowerCase();
  if (normalizedKey.startsWith("openinghistory_") || normalizedKey.startsWith("labemailopenings_") || normalizedKey.startsWith("labinvitationopenings_")) return res.sendStatus(403);
  if (normalizedKey.startsWith("labholidaymode_")) {
    return res.status(403).json({ message: "Use the lab's scheduled task settings to change holiday mode." });
  }
  if (normalizedKey.startsWith(approvalPrefix.toLowerCase())) {
    const labId = parsePositiveInt(SettingKey.slice(approvalPrefix.length));
    const requester = await reengagement.getRequester(req.userData?.id);
    if (!labId || SettingKey !== reengagement.approvalSettingKey(labId) ||
        !reengagement.canApprove(requester) || Number(requester.FK_Lab) !== labId) {
      return res.status(403).json({ message: "You do not have permission to change this lab’s re-engagement policy." });
    }
    if (SettingValue !== "true" && SettingValue !== "false") {
      return res.status(400).json({ message: "The approval setting must be true or false." });
    }
    const setting = await reengagement.appointmentTransaction(async (transaction) => {
      await reengagement.lockPolicy(labId, transaction);
      const [row, created] = await model.systemSetting.findOrCreate({
        where: { SettingKey }, defaults: { SettingValue }, transaction,
      });
      if (!created) await row.update({ SettingKey, SettingValue }, { transaction });
      return row;
    });
    return res.status(200).json(setting);
  }

  if (normalizedKey.startsWith("labsettings_")) {
    const labId = parsePositiveInt(SettingKey.slice("LabSettings_".length));
    const requester = await reengagement.getRequester(req.userData?.id);
    if (!labId || SettingKey !== `LabSettings_${labId}` ||
        !reengagement.canApprove(requester) || Number(requester.FK_Lab) !== labId) {
      return res.status(403).json({ message: "You do not have permission to change this lab’s preferences." });
    }

    let preferences;
    try {
      preferences = JSON.parse(SettingValue);
    } catch {
      return res.status(400).json({ message: "Invalid lab preferences." });
    }
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
      return res.status(400).json({ message: "Invalid lab preferences." });
    }
    if (preferences.defaultContactMethod !== undefined && !METHODS.includes(preferences.defaultContactMethod)) {
      return res.status(400).json({ message: "Choose Email, Text message or WhatsApp as the default contact method." });
    }
    for (const key of ["deferralGraceDays", "outreachStaleDays", "staleCeilingDays"]) {
      const days = preferences[key];
      if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 365)) {
        return res.status(400).json({ message: `${key} must be a whole number from 0 to 365.` });
      }
    }
  }

  if (/^LabEmailBranding_/i.test(SettingKey)) {
    const labId = parsePositiveInt(SettingKey.slice("LabEmailBranding_".length));
    if (!labId || SettingKey !== emailBranding.settingKey(labId) || !await canWriteBranding(req, "lab", labId)) {
      return res.status(403).json({ message: "You do not have permission to update this lab’s email appearance." });
    }
    let value;
    try { value = JSON.parse(SettingValue); } catch { return res.status(400).json({ message: "Invalid email appearance settings." }); }
    if (!value || !emailBranding.THEMES.some(theme => theme.id === value.theme)) {
      return res.status(400).json({ message: "Choose one of the available email themes." });
    }
    const normalized = emailBranding.normalizeBranding(value, labId);
    if (value.logoUrl && normalized.logoUrl !== value.logoUrl) {
      return res.status(400).json({ message: "Choose a logo uploaded for this lab." });
    }
    SettingValue = JSON.stringify(normalized);
  }

  const [setting, created] = await model.systemSetting.findOrCreate({
    where: { SettingKey },
    defaults: { SettingValue }
  });

  if (!created) {
    // Compare the stored key as well. A case- or accent-insensitive database
    // collation can match the protected setting under an alternate spelling.
    if (operationsSettings.isReserved(setting.SettingKey)) return res.sendStatus(403);
    if (setting.SettingKey.startsWith(approvalPrefix)) {
      return res.status(403).json({ message: "Use the lab’s re-engagement setting to change its policy." });
    }
    const storedKey = setting.SettingKey.normalize("NFKD").replace(/\p{Mark}/gu, "").trim().toLowerCase();
    if (storedKey.startsWith("openinghistory_") || storedKey.startsWith("labemailopenings_") || storedKey.startsWith("labinvitationopenings_")) return res.sendStatus(403);
    if (storedKey.startsWith("labholidaymode_")) {
      return res.status(403).json({ message: "Use the lab's scheduled task settings to change holiday mode." });
    }
    if (storedKey.startsWith("labsettings_") && setting.SettingKey !== SettingKey) {
      return res.status(403).json({ message: "Use the canonical key to change lab preferences." });
    }
    await setting.update({ SettingValue });
  }

  // If the general timezone was updated, reload all jobs
  if (SettingKey === "GeneralTimezone") {
    await reloadAllJobs();
  }

  // Keep branding upload storage tidy by deleting unreferenced files.
  const isBrandingSetting =
    SettingKey === BRANDING_SETTING_KEYS.LOGO_URL ||
    SettingKey === BRANDING_SETTING_KEYS.FAVICON_URL ||
    (SettingKey.startsWith("LabBranding_") || SettingKey.startsWith("LabEmailBranding_"));
  if (isBrandingSetting) {
    await cleanupUnusedBrandingAssets();
  }

  res.status(200).json(setting);
});

exports.getEmailBranding = asyncHandler(async (req, res) => {
  const labId = parsePositiveInt(req.params.labId);
  if (!labId || !await canWriteBranding(req, "lab", labId)) {
    return res.status(403).json({ message: "You do not have permission to manage this lab’s email appearance." });
  }
  res.json({ ...await emailBranding.loadBranding(labId), themes: emailBranding.THEMES });
});

exports.previewEmailBranding = asyncHandler(async (req, res) => {
  const labId = parsePositiveInt(req.params.labId);
  if (!labId || !await canWriteBranding(req, "lab", labId)) {
    return res.status(403).json({ message: "You do not have permission to manage this lab’s email appearance." });
  }
  const lab = await model.lab.findByPk(labId);
  if (!lab) return res.status(404).json({ message: "Lab not found." });
  const { htmlBody } = await emailBranding.prepareEmail({
    lab, title: "We look forward to seeing you.", category: "Study reminder",
    htmlBody: "<p>Dear Caregiver,</p><p>Thank you for taking part in our research. Your study-specific message and instructions will appear here.</p><p>Please reply if you have any questions.</p><p>Best,<br>Your research team</p>",
    details: [{ label: "When", value: "Your appointment date and time" }, { label: "Where", value: lab.Location || "Your study location" }],
  }, { preview: true, branding: req.body });
  res.json({ htmlBody });
});
