/**
 * Context-aware opening lines for automated emails.
 *
 * Pure (no I/O). Rules decide WHICH moments apply (season, birthday, first visit,
 * a student's first studies ...). Wording comes from hand-written variants, which
 * can be enriched with AI-generated variants for the same moment (see
 * services/openingVariantService.js). Picking is deterministic for a given seed and pool.
 * See docs/personalized-email-openings-plan.md.
 */
const NEW_STUDENT_ASSIGNMENT_LIMIT = 3;
const MAX_MOMENTS = 2;
const BIRTHDAY_WINDOW_DAYS = 7;
const LONG_TIME_NO_SEE_DAYS = 180;
const LOYAL_FAMILY_VISITS = 3;

// priority: lower wins. audience: who may receive it. needs: placeholders the variants use.
// intent: plain-language brief for the AI variant generator (never contains personal data).
// invitationVariants: wording for study invitations, where no visit is booked yet. Moments
// without it use the same wording in invitations as in family reminders.
const MOMENTS = [
  // ── Family-specific ──────────────────────────────────────────────
  {
    id: "birthdayToday", priority: 1, audience: ["family"], needs: ["childName"],
    intent: "It is the child's birthday today. Wish them a happy birthday by name.",
    variants: [
      "Happy birthday to {{childName}}!",
      "Wishing {{childName}} a happy birthday today.",
    ],
  },
  {
    id: "birthdayUpcoming", priority: 1, audience: ["family"], needs: ["childName"],
    intent: "The child's birthday is coming up within the week. Wish them an early happy birthday by name; you may say a birthday is on its way.",
    variants: [
      "Happy early birthday to {{childName}}!",
      "Wishing {{childName}} a happy birthday in advance.",
    ],
  },
  {
    id: "birthdayRecent", priority: 1, audience: ["family"], needs: ["childName"],
    intent: "The child had a birthday within the past week. Wish them a happy belated birthday by name.",
    variants: [
      "Happy belated birthday to {{childName}}!",
      "We hope {{childName}} had a lovely birthday.",
    ],
  },
  {
    id: "familyFirstVisit", priority: 2, audience: ["family"], needs: [],
    intent: "This is the family's first visit with the lab. Welcome them briefly.",
    variants: [
      "Welcome to the lab, and thank you for joining us.",
      "We're looking forward to your family's first visit.",
    ],
  },
  {
    id: "familyLongTimeNoSee", priority: 3, audience: ["family"], needs: [],
    intent: "The family has taken part before, but not for a good while. Say it's lovely to see them again.",
    variants: [
      "It's lovely to welcome your family back.",
      "We're glad your family is joining us again.",
    ],
    invitationVariants: [
      "It's been a while, and we hope your family is doing well.",
      "Thank you for taking part in our research before. We hope you've all been well.",
    ],
  },
  {
    id: "familyLoyal", priority: 3.5, audience: ["family"], needs: [],
    intent: "The family has taken part many times. Thank them in general terms for being a regular part of the lab. Do not state counts.",
    variants: [
      "Thank you for taking part again.",
      "We appreciate your family's continued support.",
    ],
    invitationVariants: [
      "Thank you for taking part in our studies before.",
      "We appreciate your family's continued support.",
    ],
  },

  // ── Student-specific ─────────────────────────────────────────────
  {
    id: "studentNew", priority: 2, audience: ["student"], needs: [],
    intent: "The student researcher is just starting to run studies. Wish them luck and encourage them to learn and enjoy it.",
    variants: [
      "Good luck with your first few studies. Every session is a chance to learn something new, so ask questions and enjoy it.",
      "You're just getting started, and that's the best time to be curious. Good luck, and don't hesitate to ask for help.",
      "Welcome to the fun part. Each study teaches you something, so take your time and learn as you go. You've got this.",
    ],
  },
  {
    id: "studentExams", priority: 3, audience: ["student"], needs: [], window: [[4, 5, 4, 25], [12, 5, 12, 20]],
    intent: "It is exam season for university students. Wish them luck with exams and thank them for fitting studies in.",
    variants: [
      "Good luck with exams, and thank you for fitting studies into a busy stretch.",
      "We know it's exam season. Thank you for making time for the lab, and best of luck with your finals.",
      "Wishing you a smooth exam period. We appreciate you keeping things running for the lab.",
    ],
  },
  {
    id: "studentReadingWeek", priority: 3, audience: ["student"], needs: [], window: [[2, 14, 2, 24]],
    intent: "It is around reading week for university students. Hope they get some rest.",
    variants: [
      "Hope you get some well-earned rest this reading week.",
      "If you have reading week coming up, we hope it's a restful one.",
    ],
  },

  {
    id: "studentMidTerm", priority: 4, audience: ["student"], needs: [], window: [[3, 8, 3, 19]],
    intent: "It is the middle of the university term, with spring getting closer. Hope the term is going well.",
    variants: [
      "We hope the term is treating you well as spring gets closer.",
      "Thank you for keeping up with studies in the middle of a busy term.",
    ],
  },
  {
    id: "studentEarlySummer", priority: 4, audience: ["student"], needs: [], window: [[6, 6, 6, 28]],
    intent: "The university term has just ended and summer is starting. Hope the summer is off to a good start.",
    variants: [
      "We hope your summer is off to a good start.",
      "Now that the term is wrapped up, we hope you're getting a little time to recharge.",
    ],
  },

  // ── Year-round ambient moments ───────────────────────────────────
  {
    id: "newYear", priority: 4, audience: ["family", "student"], needs: [], window: [[1, 1, 1, 15]],
    intent: "It is early January. Wish them a happy new year and hope they had a relaxing break.",
    variants: [
      "Happy New Year!",
      "We hope your year is off to a good start.",
    ],
  },
  {
    id: "deepWinter", priority: 4, audience: ["family", "student"], needs: [], window: [[1, 16, 2, 13]],
    intent: "It is the coldest stretch of winter. Hope they are staying warm and cozy.",
    variants: [
      "We hope you're keeping warm this winter.",
      "We hope winter is treating you well.",
    ],
  },
  {
    id: "lateWinter", priority: 4, audience: ["family", "student"], needs: [], window: [[2, 14, 3, 7]],
    intent: "It is late winter and spring is not far off. Keep it light and hopeful.",
    variants: [
      "We hope you're enjoying the longer days.",
      "We hope the last weeks of winter are going well.",
    ],
  },
  {
    id: "marchBreak", priority: 4, audience: ["family"], needs: [], window: [[3, 8, 3, 19]],
    intent: "Mention March in every sentence and hope the month is going well.",
    variants: [
      "We hope your March is going well.",
      "We hope you're enjoying the longer days.",
    ],
  },
  {
    id: "spring", priority: 4, audience: ["family", "student"], needs: [], window: [[3, 20, 5, 10]],
    intent: "Mention spring. Simply hope they are enjoying spring.",
    variants: [
      "We hope you're enjoying the spring weather.",
      "We hope spring is treating you well.",
    ],
  },
  {
    id: "lateSpring", priority: 4, audience: ["family", "student"], needs: [], window: [[5, 11, 6, 5]],
    intent: "It is late spring, flowers and warm weather. Keep it light.",
    variants: [
      "We hope you're enjoying the longer days.",
      "We hope you're having a lovely spring.",
    ],
  },
  {
    id: "schoolYearEnd", priority: 4, audience: ["family"], needs: [], window: [[6, 6, 6, 28]],
    intent: "Mention June in every sentence and wish the family a good month.",
    variants: [
      "We hope your June is going well.",
      "Wishing your family a lovely start to summer.",
    ],
  },
  {
    id: "summer", priority: 4, audience: ["family", "student"], needs: [], window: [[6, 29, 8, 15]],
    intent: "Mention summer. Simply hope they are enjoying summer.",
    variants: [
      "We hope you're enjoying the summer.",
      "Hope the summer is treating you and your family well.",
      "We hope you're finding some time to enjoy the sunshine.",
    ],
  },
  {
    id: "lateSummer", priority: 4, audience: ["family", "student"], needs: [], window: [[8, 16, 8, 31]],
    intent: "It is the last stretch of summer. Light and relaxed.",
    variants: [
      "We hope you're enjoying the last weeks of summer.",
      "We hope you've had a lovely summer.",
    ],
  },
  {
    id: "backToSchool", priority: 4, audience: ["family", "student"], needs: [], window: [[9, 1, 9, 20]],
    intent: "Mention September in every sentence. Simply wish the family a good September.",
    variants: [
      "We hope September is off to a good start.",
      "We hope your September is going well.",
    ],
  },
  {
    id: "autumn", priority: 4, audience: ["family", "student"], needs: [], window: [[9, 21, 10, 31]],
    intent: "It is autumn, with fall colours and cooler air. Keep it light.",
    variants: [
      "We hope you're enjoying the fall colours.",
      "We hope autumn is treating you well.",
    ],
  },
  {
    id: "lateFall", priority: 4, audience: ["family", "student"], needs: [], window: [[11, 1, 11, 30]],
    intent: "It is November, the days are shorter and darker. Hope they are keeping cozy.",
    variants: [
      "The days are getting shorter, and we hope you're staying cozy.",
      "We hope you're settling in comfortably as the evenings get darker.",
    ],
  },
  {
    id: "earlyDecember", priority: 4, audience: ["family", "student"], needs: [], window: [[12, 1, 12, 14]],
    intent: "It is early December, a busy time of year. Thank them for making time.",
    variants: [
      "We hope December is off to a good start.",
      "Thank you for making time for us this December.",
    ],
    invitationVariants: [
      "We hope December is off to a good start.",
      "We hope your December is going well.",
    ],
  },
  {
    id: "winterHoliday", priority: 4, audience: ["family", "student"], needs: [], window: [[12, 15, 12, 31]],
    intent: "Mention December in every sentence. Wish the family a good December.",
    variants: [
      "Wishing you a peaceful holiday season.",
      "We hope you're having a lovely December.",
    ],
  },
  {
    id: "fridayWeekend", priority: 5, audience: ["family", "student"], needs: [], weekday: 5,
    intent: "The email is going out on a Friday. Wish them a good weekend.",
    variants: ["Wishing you a lovely weekend ahead.", "We hope you have a good weekend coming up."],
  },
];

const MOMENT_BY_ID = Object.fromEntries(MOMENTS.map((moment) => [moment.id, moment]));

function enabled() {
  return process.env.EMAIL_OPENINGS_ENABLED !== "false";
}

// ── Date helpers ────────────────────────────────────────────────────
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Calendar date in the lab timezone (falls back to UTC on a bad zone).
function todayParts(now, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC", year: "numeric", month: "numeric", day: "numeric", weekday: "short",
    }).formatToParts(now);
    const get = (type) => parts.find((part) => part.type === type).value;
    return { year: Number(get("year")), month: Number(get("month")), day: Number(get("day")), weekday: WEEKDAYS[get("weekday")] };
  } catch {
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate(), weekday: now.getUTCDay() };
  }
}

const dayNumber = (year, month, day) => Date.UTC(year, month - 1, day) / 86400000;

function inWindows(windows, today) {
  const value = today.month * 100 + today.day;
  return windows.some(([sm, sd, em, ed]) => value >= sm * 100 + sd && value <= em * 100 + ed);
}

/**
 * Birthday proximity for a child. offset: 0 today, 1..7 upcoming, -7..-1 recent.
 * `turning` is the age reached on that birthday. Feb 29 is celebrated on Feb 28
 * in non-leap years. Returns null outside the window or for unusable dates.
 */
function birthdayInfo(dob, today) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob || ""));
  if (!match) return null;
  const [birthYear, birthMonth, birthDay] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const birth = new Date(Date.UTC(birthYear, birthMonth - 1, birthDay));
  if (birth.toISOString().slice(0, 10) !== match[0]) return null;
  const now = dayNumber(today.year, today.month, today.day);
  for (const year of [today.year - 1, today.year, today.year + 1]) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const day = birthMonth === 2 && birthDay === 29 && !leap ? 28 : birthDay;
    const offset = dayNumber(year, birthMonth, day) - now;
    const turning = year - birthYear;
    if (Math.abs(offset) <= BIRTHDAY_WINDOW_DAYS && turning >= 1) return { offset, turning };
  }
  return null;
}

// The child with the nearest birthday (ties: first listed) from [{ name, dob }].
function nearestBirthday(children, today) {
  let best = null;
  for (const child of children || []) {
    const info = birthdayInfo(child.dob, today);
    const name = String(child.name || "").trim().split(/\s+/)[0];
    if (!info || !name || name.toUpperCase() === "UNKNOWN") continue;
    if (!best || Math.abs(info.offset) < Math.abs(best.offset)) best = { ...info, name, childId: child.id };
  }
  return best;
}

// ── Moment selection and wording ────────────────────────────────────
// Audiences: "family" (reminder of a booked visit), "invitation" (a family being invited
// to a study, nothing booked) and "student". Invitations share the family moments.
const isFamily = (audience) => audience === "family" || audience === "invitation";
// AI pools are shared with reminders, so invitations skip lines that assume a booked visit.
const IMPLIES_VISIT = /\b(again|join\w*|mak\w* time|tak\w* part|see(ing)? you|welcom\w*|thank\w*)\b/i;
const wordingFor = (audience, moment) => (audience === "invitation" && moment.invitationVariants) || moment.variants;

function activeMoments({ audience, facts = {}, now = new Date(), timeZone }) {
  const today = todayParts(now, timeZone);
  const active = [];
  const add = (id, vars = {}) => active.push({ moment: MOMENT_BY_ID[id], vars });

  if (isFamily(audience)) {
    const birthday = nearestBirthday(facts.children, today);
    if (birthday) {
      const vars = { childName: birthday.name, childId: birthday.childId };
      add(birthday.offset === 0 ? "birthdayToday" : birthday.offset > 0 ? "birthdayUpcoming" : "birthdayRecent", vars);
    }
    const visits = facts.completedVisits;
    // Being invited is not a first visit, so new families get a seasonal line instead.
    if (visits === 0) { if (audience === "family") add("familyFirstVisit"); }
    else if (visits > 0 && facts.daysSinceLastVisit >= LONG_TIME_NO_SEE_DAYS) add("familyLongTimeNoSee");
    else if (visits >= LOYAL_FAMILY_VISITS) add("familyLoyal");
  } else if (audience === "student") {
    const count = facts.assignmentCount;
    if (count > 0 && count <= NEW_STUDENT_ASSIGNMENT_LIMIT) add("studentNew");
  }

  for (const moment of MOMENTS) {
    if (!moment.audience.includes(isFamily(audience) ? "family" : audience) || active.some((entry) => entry.moment === moment)) continue;
    if (moment.window ? inWindows(moment.window, today) : moment.weekday === today.weekday) add(moment.id);
  }
  return active
    .sort((a, b) => a.moment.priority - b.moment.priority)
    .slice(0, isFamily(audience) ? 1 : MAX_MOMENTS);
}

function hashSeed(value) {
  let hash = 5381;
  for (const char of String(value)) hash = ((hash << 5) + hash + char.charCodeAt(0)) >>> 0;
  return hash;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;
const placeholdersIn = (text) => [...String(text).matchAll(PLACEHOLDER)].map((match) => match[1]);
const fillable = (text, vars) => placeholdersIn(text).every((name) => vars[name]);
const fill = (text, vars) => String(text).replace(PLACEHOLDER, (_, name) => escapeHtml(vars[name]));

// Require a seasonal cue for generated family wishes, even when the text
// came from a previously populated pool.
const SEASON_CUES = {
  newYear: /\b(new year|January|start to the year)\b/i,
  deepWinter: /\b(winter|warm|cozy)\b/i,
  lateWinter: /\b(winter|longer days|spring)\b/i,
  marchBreak: /\bMarch\b/i,
  spring: /\b(spring|longer days)\b/i,
  lateSpring: /\b(spring|longer days)\b/i,
  schoolYearEnd: /\b(June|summer)\b/i,
  summer: /\b(summer|sunshine)\b/i,
  lateSummer: /\b(summer|August)\b/i,
  backToSchool: /\bSeptember\b/i,
  autumn: /\b(fall|autumn)\b/i,
  lateFall: /\b(November|shorter days|evenings)\b/i,
  earlyDecember: /\bDecember\b/i,
  winterHoliday: /\b(December|holiday season)\b/i,
  fridayWeekend: /\bweekend\b/i,
};

/**
 * Validate one AI-written variant for a moment. Returns the cleaned sentence or
 * null. Deliberately strict: anything odd falls back to the hand-written wording.
 */
function validateVariant(text, moment) {
  if (typeof text !== "string") return null;
  const value = text.trim();
  if (value.length < 20 || value.length > 90 || value.split(/\s+/).length > 12) return null;
  if (!/^[A-Z][A-Za-z ’',{}-]+[.!]$/.test(value)) return null;
  if (/[{}]/.test(value.replace(PLACEHOLDER, ""))) return null;
  if (/\b(prepare|bring|arrive|remember|reply|confirm\w*|cancel\w*|appointment|reschedule|payment|gift|promise|must|please|need|should)\b/i.test(value)) return null;
  if (/\b(exciting opportunity|hope this (email|message) finds you|valued|dear)\b/i.test(value)) return null;
  if (/\b(develop\w*|diagnos\w*|delay\w*|health\w*|score\w*|eligib\w*|autis\w*|milestone\w*)\b/i.test(value)) return null;
  if (SEASON_CUES[moment.id]) {
    if (!/^(We hope |Hope |Wishing you |We wish you )/.test(value)) return null;
    if (/\b(solid|right|ahead|break|weather is going|sunshine is|days are off)\b/i.test(value)) return null;
    if (moment.id === "winterHoliday" && /\b(start|beginning)\b/i.test(value)) return null;
    if (!SEASON_CUES[moment.id].test(value)) return null;
    if (/\b(gentle|peaceful|quiet|calm|mild|feels?|visit|study|lab|tomorrow|today|birthday|school|travel|celebrat\w*)\b/i.test(value)) return null;
  }
  const names = placeholdersIn(value);
  if (names.some((name) => !moment.needs.includes(name))) return null;
  if (moment.needs.includes("childName") && names.length !== 1) return null;
  return value;
}

function allowGeneratedWording(audience, moment) {
  return !isFamily(audience) || Object.hasOwn(SEASON_CUES, moment.id);
}

/**
 * Build the opening paragraph (HTML, "" when nothing applies).
 * pools: { [momentId]: [validated AI variants] }, optional. Variants are chosen
 * deterministically from hand-written + AI wording using `seed`.
 */
function composeOpening({ audience, facts, now = new Date(), timeZone, seed = "", pools = {} }) {
  if (!enabled()) return "";
  const sentences = activeMoments({ audience, facts, now, timeZone }).map(({ moment, vars }, index) => {
    const handwritten = wordingFor(audience, moment).filter((variant) => fillable(variant, vars));
    // Keep claims about a particular family entirely in reviewed copy.
    const ai = !allowGeneratedWording(audience, moment)
      ? [] : (pools[moment.id] || []).filter((variant) => validateVariant(variant, moment)
        && !(audience === "invitation" && IMPLIES_VISIT.test(variant)));
    const hash = hashSeed(`${seed}|${moment.id}|${index}`);
    // Prefer fresh AI wording when we have it; the hand-written set stays the fallback.
    const options = ai.length && hash % 10 < 7 ? ai : handwritten;
    return fill(options[Math.floor(hash / 10) % options.length], vars);
  });
  return sentences.length ? `<p>${sentences.join(" ")}</p>` : "";
}

const familyOpening = (options = {}) => composeOpening({ ...options, audience: "family" });
const studentOpening = (options = {}) => composeOpening({ ...options, audience: "student" });

module.exports = {
  NEW_STUDENT_ASSIGNMENT_LIMIT,
  LOYAL_FAMILY_VISITS,
  allowGeneratedWording,
  MOMENTS,
  MOMENT_BY_ID,
  todayParts,
  birthdayInfo,
  nearestBirthday,
  activeMoments,
  validateVariant,
  composeOpening,
  familyOpening,
  studentOpening,
};
