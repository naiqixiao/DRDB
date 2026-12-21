/**
 * Context-aware opening lines for automated emails.
 *
 * Pure (no I/O). Rules decide WHICH moments apply (season, birthday, first visit,
 * a student's first studies ...). Wording comes from hand-written variants, which
 * can be enriched with AI-generated variants for the same moment (see
 * services/openingVariantService.js). Picking is deterministic per seed, so a
 * preview and the real send agree.
 * See docs/personalized-email-openings-plan.md.
 */
const NEW_STUDENT_ASSIGNMENT_LIMIT = 3;
const MAX_MOMENTS = 2;
const BIRTHDAY_WINDOW_DAYS = 7;
const LONG_TIME_NO_SEE_DAYS = 180;
const LOYAL_FAMILY_VISITS = 3;

const AGE_WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

// priority: lower wins. audience: who may receive it. needs: placeholders the variants use.
// intent: plain-language brief for the AI variant generator (never contains personal data).
const MOMENTS = [
  // ── Family-specific ──────────────────────────────────────────────
  {
    id: "birthdayToday", priority: 1, audience: ["family"], needs: ["childName"],
    intent: "It is the child's birthday today. Wish them a happy birthday by name.",
    variants: [
      "Happy birthday to {{childName}}! We're so glad to be part of such a special day.",
      "It's {{childName}}'s birthday today, so a very happy birthday from all of us.",
      "Today is {{childName}}'s big day. Happy birthday, and thank you for sharing it with us.",
    ],
  },
  {
    id: "birthdayUpcoming", priority: 1, audience: ["family"], needs: ["childName"],
    intent: "The child's birthday is coming up within the week. Wish them an early happy birthday by name; you may say a birthday is on its way.",
    variants: [
      "A birthday is just around the corner for {{childName}}, so happy early birthday!",
      "We hear {{childName}}'s birthday is coming up soon. We hope the celebrations are fun for the whole family.",
      "With {{childName}} about to turn {{age}}, it must be an exciting week at your house. Happy early birthday!",
      "Happy early birthday to {{childName}}! We hope there's cake involved.",
    ],
  },
  {
    id: "birthdayRecent", priority: 1, audience: ["family"], needs: ["childName"],
    intent: "The child had a birthday within the past week. Wish them a happy belated birthday by name.",
    variants: [
      "Happy belated birthday to {{childName}}! We hope the celebration was wonderful.",
      "We hope {{childName}}'s birthday this week was full of cake and good company.",
      "Belated congratulations on turning {{age}}, {{childName}}!",
      "A belated happy birthday to {{childName}} from everyone here.",
    ],
  },
  {
    id: "familyFirstVisit", priority: 2, audience: ["family"], needs: [],
    intent: "This is the family's first visit with the lab. Welcome them warmly and reassure them the visit will be easy and relaxed.",
    variants: [
      "Welcome, and thank you for joining us. We're glad to meet you and your family, and we'll do our best to make the visit easy and comfortable.",
      "We're really looking forward to meeting you for the first time. There's nothing to prepare, and we'll take things at your child's pace.",
      "Thank you for taking the step to join us. We're happy to have you, and we'll make sure your first visit feels relaxed.",
    ],
  },
  {
    id: "familyLongTimeNoSee", priority: 3, audience: ["family"], needs: [],
    intent: "The family has taken part before, but not for a good while. Say it's lovely to see them again.",
    variants: [
      "It's been a little while, and we're delighted to welcome your family back.",
      "Welcome back! It's lovely to see you again after some time away.",
      "We're so happy you're joining us again. Thank you for coming back.",
    ],
  },
  {
    id: "familyLoyal", priority: 3.5, audience: ["family"], needs: [],
    intent: "The family has taken part many times. Thank them in general terms for being a regular part of the lab. Do not state counts.",
    variants: [
      "Thank you for being such a familiar and welcome face around the lab.",
      "We're grateful for your family's continued support. It truly makes our research possible.",
      "It's always a pleasure to see you again. Thank you for sticking with us.",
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
      "Happy New Year! We hope you had a relaxing break.",
      "Welcome to the new year. We hope the holidays were restful and you're settling back into routine.",
      "Wishing you a happy and healthy start to the year. We hope you had a lovely break.",
    ],
  },
  {
    id: "deepWinter", priority: 4, audience: ["family", "student"], needs: [], window: [[1, 16, 2, 13]],
    intent: "It is the coldest stretch of winter. Hope they are staying warm and cozy.",
    variants: [
      "We hope you're keeping warm through this cold stretch.",
      "Winter is in full swing, so we hope you're staying cozy.",
      "Thank you for braving the cold to be in touch with us. Stay warm out there.",
    ],
  },
  {
    id: "lateWinter", priority: 4, audience: ["family", "student"], needs: [], window: [[2, 14, 3, 7]],
    intent: "It is late winter and spring is not far off. Keep it light and hopeful.",
    variants: [
      "Spring is on its way, and we hope the last of winter is treating you kindly.",
      "We hope you're hanging in there. Warmer days are just around the corner.",
    ],
  },
  {
    id: "marchBreak", priority: 4, audience: ["family"], needs: [], window: [[3, 8, 3, 19]],
    intent: "It is around March break, when many schools are closed. Hope the family enjoys the break.",
    variants: [
      "We hope March break is giving your family some time to relax.",
      "If your kids are on March break, we hope you're all enjoying the change of pace.",
    ],
  },
  {
    id: "spring", priority: 4, audience: ["family", "student"], needs: [], window: [[3, 20, 5, 10]],
    intent: "It is spring. Mention the longer days and the weather improving, lightly.",
    variants: [
      "Spring has finally arrived, and we hope you're enjoying the longer days.",
      "We hope you're getting out to enjoy the spring weather.",
      "With the days getting warmer, we hope spring is treating you well.",
    ],
  },
  {
    id: "lateSpring", priority: 4, audience: ["family", "student"], needs: [], window: [[5, 11, 6, 5]],
    intent: "It is late spring, flowers and warm weather. Keep it light.",
    variants: [
      "We hope you're enjoying the warm spring weather.",
      "Everything is in bloom, and we hope you're finding time to enjoy it.",
    ],
  },
  {
    id: "schoolYearEnd", priority: 4, audience: ["family"], needs: [], window: [[6, 6, 6, 28]],
    intent: "The school year is winding down. Acknowledge how busy the end of term can be and hope for a good summer ahead.",
    variants: [
      "The school year is winding down, and we hope the end of term isn't too hectic for you.",
      "We know the end of the school year is a busy time. Thank you for making room for us.",
    ],
  },
  {
    id: "summer", priority: 4, audience: ["family", "student"], needs: [], window: [[6, 29, 8, 15]],
    intent: "It is summer. Hope they are enjoying the summer, the sunshine or some time off.",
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
      "We hope you're making the most of the last days of summer.",
      "The end of summer is in sight, and we hope it's been a good one.",
    ],
  },
  {
    id: "backToSchool", priority: 4, audience: ["family", "student"], needs: [], window: [[9, 1, 9, 20]],
    intent: "It is back-to-school time. Hope the new school year and routines are going smoothly.",
    variants: [
      "We hope the new school year is off to a smooth start for your family.",
      "Back-to-school season is here, and we hope everyone is settling into their routines.",
      "Welcome back to a new term. We hope the transition has been a gentle one.",
    ],
  },
  {
    id: "autumn", priority: 4, audience: ["family", "student"], needs: [], window: [[9, 21, 10, 31]],
    intent: "It is autumn, with fall colours and cooler air. Keep it light.",
    variants: [
      "We hope you're enjoying the fall colours.",
      "With the leaves changing, we hope autumn is treating you well.",
      "Crisp air and colourful leaves: we hope you're enjoying the season.",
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
      "We know this is a busy time of year, and we appreciate you making time for us.",
      "December can get hectic, so thank you for fitting us in.",
    ],
  },
  {
    id: "winterHoliday", priority: 4, audience: ["family", "student"], needs: [], window: [[12, 15, 12, 31]],
    intent: "It is the winter holiday season. Wish them a restful break without referring to any specific holiday.",
    variants: [
      "We hope you're having a restful holiday season.",
      "Wishing you a peaceful and happy holiday break.",
      "We hope you're finding some time to rest and enjoy the people you love.",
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
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || ""));
  if (!match) return null;
  const [birthYear, birthMonth, birthDay] = [Number(match[1]), Number(match[2]), Number(match[3])];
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
    if (!best || Math.abs(info.offset) < Math.abs(best.offset)) best = { ...info, name };
  }
  return best;
}

// ── Moment selection and wording ────────────────────────────────────
function activeMoments({ audience, facts = {}, now = new Date(), timeZone }) {
  const today = todayParts(now, timeZone);
  const active = [];
  const add = (id, vars = {}) => active.push({ moment: MOMENT_BY_ID[id], vars });

  if (audience === "family") {
    const birthday = nearestBirthday(facts.children, today);
    if (birthday) {
      const vars = { childName: birthday.name, age: AGE_WORDS[birthday.turning] || String(birthday.turning) };
      add(birthday.offset === 0 ? "birthdayToday" : birthday.offset > 0 ? "birthdayUpcoming" : "birthdayRecent", vars);
    }
    const visits = facts.completedVisits;
    if (visits === 0) add("familyFirstVisit");
    else if (visits > 0 && facts.daysSinceLastVisit >= LONG_TIME_NO_SEE_DAYS) add("familyLongTimeNoSee");
    else if (visits >= LOYAL_FAMILY_VISITS) add("familyLoyal");
  } else if (audience === "student") {
    const count = facts.assignmentCount;
    if (count > 0 && count <= NEW_STUDENT_ASSIGNMENT_LIMIT) add("studentNew");
  }

  for (const moment of MOMENTS) {
    if (!moment.audience.includes(audience) || active.some((entry) => entry.moment === moment)) continue;
    if (moment.window ? inWindows(moment.window, today) : moment.weekday === today.weekday) add(moment.id);
  }
  return active
    .sort((a, b) => a.moment.priority - b.moment.priority)
    .slice(0, MAX_MOMENTS);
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

/**
 * Validate one AI-written variant for a moment. Returns the cleaned sentence or
 * null. Deliberately strict: anything odd falls back to the hand-written wording.
 */
function validateVariant(text, moment) {
  const value = String(text || "").trim();
  if (value.length < 20 || value.length > 240) return null;
  if (/[<>]|https?:|www\.|@/i.test(value)) return null;
  if (/\d/.test(value)) return null; // no dates, counts, or ages as digits
  if ((value.match(/!/g) || []).length > 1) return null;
  if (/\b(exciting opportunity|hope this (email|message) finds you|valued|dear)\b/i.test(value)) return null;
  if (/\b(develop\w*|diagnos\w*|delay\w*|health\w*|score\w*|eligib\w*|autis\w*|milestone\w*)\b/i.test(value)) return null;
  const names = placeholdersIn(value);
  if (names.some((name) => !moment.needs.includes(name))) return null;
  if (moment.needs.includes("childName") && !names.includes("childName")) return null;
  return value;
}

/**
 * Build the opening paragraph (HTML, "" when nothing applies).
 * pools: { [momentId]: [validated AI variants] }, optional. Variants are chosen
 * deterministically from hand-written + AI wording using `seed`.
 */
function composeOpening({ audience, facts, now = new Date(), timeZone, seed = "", pools = {} }) {
  if (!enabled()) return "";
  const sentences = activeMoments({ audience, facts, now, timeZone }).map(({ moment, vars }, index) => {
    const handwritten = moment.variants.filter((variant) => fillable(variant, vars));
    const ai = (pools[moment.id] || []).filter((variant) => fillable(variant, vars));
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
