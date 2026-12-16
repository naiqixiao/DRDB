const model = require("../models/DRDB");
const { AiServiceError, callProvider, currentProviderInfo } = require("./aiProvider");
const {
  isCompletedSchedule,
  scheduleDate,
  daysSince,
  buildParticipationProfile,
} = require("./participationProfile");

const INTENTION_VALUES = ["Likely", "Uncertain", "Unlikely"];

const FIELD_SPECS = [
  { key: "participationSummary", maxLength: 700 },
  { key: "intentionAssessment", maxLength: 20, allowedValues: INTENTION_VALUES, fallback: "Uncertain" },
  { key: "intentionRationale", maxLength: 400 },
];

function summarizeStudyTypes(historicalAppointments) {
  const types = new Set();
  for (const appointment of historicalAppointments) {
    if (isCompletedSchedule(appointment.Schedule) && appointment.Study && appointment.Study.StudyType) {
      types.add(appointment.Study.StudyType);
    }
  }
  return [...types];
}

function mostRecentCompletedStudy(historicalAppointments, now) {
  let best = null;
  for (const appointment of historicalAppointments) {
    if (!isCompletedSchedule(appointment.Schedule)) continue;
    const date = scheduleDate(appointment.Schedule);
    if (!date) continue;
    if (!best || date > best.date) {
      best = { date, studyName: (appointment.Study && appointment.Study.StudyName) || "a study" };
    }
  }
  return best ? { studyName: best.studyName, daysAgo: daysSince(best.date, now) } : null;
}

function distinctChildCount(historicalAppointments) {
  return new Set(historicalAppointments.map((appointment) => appointment.Child && appointment.Child.id).filter(Boolean)).size;
}

function distinctStudyCount(historicalAppointments) {
  return new Set(
    historicalAppointments
      .filter((appointment) => isCompletedSchedule(appointment.Schedule))
      .map((appointment) => appointment.Study && appointment.Study.id)
      .filter(Boolean)
  ).size;
}

const FAMILY_SUMMARY_SYSTEM_PROMPT = [
  "You help staff at a child-development research lab (a university psychology lab, not a clinic) decide how to approach a family before contacting them about a new study.",
  "Families volunteer; children take part in short studies (in-person visits or online sessions). There is no treatment, diagnosis, or patient relationship: never use words like treatment, therapy, patient, or client.",
  "",
  "You write two things from the counts in the user message:",
  "1. participationSummary: 2-4 short, neutral sentences a staff member can skim in 10 seconds. Cover, in this order: how experienced the family is with the lab (sessions, study types), how reliable they have been (no-shows, cancellations), how recent the last session and last contact were, and end with one practical, neutral tip for the person contacting them (for example: reintroduce the lab because contact was long ago; mention online options because they have done online studies; confirm the time a day ahead because of a recent no-show).",
  "2. An advisory intention-to-participate assessment, written as intentionRationale first, then intentionAssessment.",
  "",
  "Assessment rubric (apply in order; use the first rule that matches):",
  "- Unlikely: 2 or more recent no-shows; OR 2 or more recent cancellations and no session completed in the last 12 months; OR 4 or more contact attempts with no completed sessions ever.",
  "- Likely: at least 1 completed session, the most recent completed study was within the last 12 months, no recent no-shows, and at most 1 recent cancellation.",
  "- Uncertain: everything else, including sparse or mixed data. When in doubt, choose Uncertain.",
  "",
  "intentionRationale: one or two sentences naming the specific numbers that decided the rule (e.g. \"3 completed sessions, the latest about 4 months ago, and no recent no-shows.\"). Do not speculate about the family's reasons, feelings, schedule, or character.",
  "",
  "Rules:",
  "- Use only facts in the user message. If a value is unknown or zero, say so plainly or leave it out; never guess.",
  "- Use approximate time (\"about 4 months ago\"), never calendar dates. No names, emails, phone numbers, HTML, or Markdown.",
  "- This is advisory and reviewed by staff; never present it as certain.",
  "- Return one JSON object only, with exactly these string fields: participationSummary, intentionRationale, intentionAssessment.",
  "- intentionAssessment must be exactly one of: Likely, Uncertain, Unlikely.",
].join("\n");

const TONE_DESCRIPTIONS = {
  new: "new (no completed sessions with the lab yet)",
  returning: "returning (has completed at least one session)",
  engaged: "engaged (3+ completed sessions and no recent no-shows)",
};

// Pre-convert day counts so the model never has to do date arithmetic.
function describeDays(days) {
  if (days == null) return "unknown";
  if (days < 14) return days + " days";
  if (days < 60) return days + " days (about " + Math.round(days / 7) + " weeks)";
  if (days < 730) return days + " days (about " + Math.round(days / 30.4) + " months)";
  return days + " days (about " + Math.round(days / 365) + " years)";
}

function buildPrompt(context) {
  return [
    "# Family participation record",
    "- Children from this family who have taken part: " + context.childCount,
    "- Completed sessions: " + context.completedSessionCount,
    "- Distinct studies completed: " + context.distinctStudyCount,
    "- Study types completed: " + (context.studyTypes.length ? context.studyTypes.join(", ") : "none"),
    "- Most recently completed study: " + (context.mostRecentStudy ? context.mostRecentStudy.studyName + ", " + describeDays(context.mostRecentStudy.daysAgo) + " ago" : "none on record"),
    "- No-shows in the last 12 months: " + context.recentNoShowCount,
    "- Cancellations in the last 12 months: " + context.recentCancellationCount,
    "- Contact attempts recorded (all time): " + context.contactAttemptCount,
    "- Time since last contact: " + describeDays(context.daysSinceLastContact),
    "- Lab's participation category: " + (TONE_DESCRIPTIONS[context.tone] || context.tone),
    "",
    "Write the summary and assessment following the rubric. Respond with JSON only:",
    '{"participationSummary":"...","intentionRationale":"...","intentionAssessment":"Likely|Uncertain|Unlikely"}',
  ].join("\n");
}

function buildPromptMessages(context) {
  return [
    { role: "system", content: FAMILY_SUMMARY_SYSTEM_PROMPT },
    { role: "user", content: buildPrompt(context) },
  ];
}

async function loadFamilySummaryContext({ familyId, labId }, now = new Date()) {
  const family = await model.family.findByPk(familyId, {
    attributes: ["id", "AssignedLab", "TrainingSet"],
  });
  if (!family) throw new AiServiceError("Family not found.", 404, "FAMILY_NOT_FOUND");
  if (process.env.AI_FAMILY_SUMMARY_ALLOW_REAL_DATA !== "true" && !family.TrainingSet) {
    throw new AiServiceError("AI testing is limited to training-set or de-identified families until real-data processing is approved.", 403, "AI_TRAINING_DATA_ONLY");
  }
  if (labId && family.AssignedLab && Number(family.AssignedLab) !== Number(labId)) {
    throw new AiServiceError("This family is outside the current lab scope.", 403, "AI_SCOPE_ERROR");
  }

  const schedules = await model.schedule.findAll({
    where: { FK_Family: familyId },
    include: [{
      model: model.appointment,
      include: [
        { model: model.study, attributes: ["id", "StudyName", "Description", "StudyType", "FK_Lab"] },
        { model: model.child, attributes: ["id", "Name"] },
      ],
    }],
    order: [["AppointmentTime", "DESC"]],
  });
  const conversations = await model.conversations.findAll({
    where: { FK_Family: familyId },
    attributes: ["Time", "createdAt"],
    order: [["Time", "DESC"]],
  });

  const profile = buildParticipationProfile(schedules, conversations, [], now);
  return {
    context: {
      tone: profile.tone,
      completedSessionCount: profile.completedSessionCount,
      recentNoShowCount: profile.recentNoShowCount,
      recentCancellationCount: profile.recentCancellationCount,
      contactAttemptCount: profile.contactAttemptCount,
      daysSinceLastContact: profile.daysSinceLastContact,
      childCount: distinctChildCount(profile.historicalAppointments),
      distinctStudyCount: distinctStudyCount(profile.historicalAppointments),
      studyTypes: summarizeStudyTypes(profile.historicalAppointments),
      mostRecentStudy: mostRecentCompletedStudy(profile.historicalAppointments, now),
    },
    hasAnyHistory: schedules.length > 0 || conversations.length > 0,
  };
}

function emptyHistoryResult(context) {
  return {
    participationSummary: "No participation history is on record for this family yet.",
    intentionAssessment: "Uncertain",
    intentionRationale: "No prior sessions or contact history are available to base an assessment on.",
    tone: context.tone,
    stats: {
      completedSessionCount: context.completedSessionCount,
      recentNoShowCount: context.recentNoShowCount,
      recentCancellationCount: context.recentCancellationCount,
      contactAttemptCount: context.contactAttemptCount,
      daysSinceLastContact: context.daysSinceLastContact,
      childCount: context.childCount,
      distinctStudyCount: context.distinctStudyCount,
      studyTypes: context.studyTypes,
    },
    provider: "none",
    model: "none",
  };
}

async function generateFamilySummary({ familyId, labId }) {
  if (process.env.AI_FAMILY_SUMMARY_ENABLED !== "true") {
    throw new AiServiceError("AI family participation summaries are disabled. Set AI_FAMILY_SUMMARY_ENABLED=true on the server.", 503, "AI_DISABLED");
  }

  const loaded = await loadFamilySummaryContext({ familyId, labId });
  if (!loaded.hasAnyHistory) {
    return emptyHistoryResult(loaded.context);
  }

  const provider = process.env.AI_FAMILY_SUMMARY_PROVIDER || process.env.AI_PROVIDER || "local";
  const draft = await callProvider(buildPromptMessages(loaded.context), FIELD_SPECS, provider, { temperature: 0.2 });
  const providerInfo = currentProviderInfo(provider);
  return {
    ...draft,
    tone: loaded.context.tone,
    stats: {
      completedSessionCount: loaded.context.completedSessionCount,
      recentNoShowCount: loaded.context.recentNoShowCount,
      recentCancellationCount: loaded.context.recentCancellationCount,
      contactAttemptCount: loaded.context.contactAttemptCount,
      daysSinceLastContact: loaded.context.daysSinceLastContact,
      childCount: loaded.context.childCount,
      distinctStudyCount: loaded.context.distinctStudyCount,
      studyTypes: loaded.context.studyTypes,
    },
    provider: providerInfo.provider,
    model: providerInfo.model,
  };
}

module.exports = {
  INTENTION_VALUES,
  AiFamilySummaryError: AiServiceError,
  summarizeStudyTypes,
  mostRecentCompletedStudy,
  distinctChildCount,
  distinctStudyCount,
  describeDays,
  buildPromptMessages,
  generateFamilySummary,
};
