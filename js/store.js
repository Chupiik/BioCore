// Progress, XP and settings, kept in the browser's local storage (no account, no server).
const KEY = "biocore.aminoacids.v2";
const DAY = 86400000;
export const MAX_STRENGTH = 5;
// the personal practice queue of AI-tailored questions never grows past this many items
export const AI_QUEUE_MAX = 30;
// a learned amino acid (strength s) comes back for review after this many days
const REVIEW_AFTER_DAYS = [0, 1, 2, 4, 8, 16];
const XP_PER_LEVEL = 200;

export const MODULES = ["amino", "genetic"];

// The e-INFRA AI endpoint every learner starts with. A save written before the endpoint moved still
// carries the old address, so `load` moves those over — and only those — to the new default.
export const DEFAULT_AI_BASE_URL = "https://llm.ai.e-infra.cz/v1/";
const LEGACY_AI_BASE_URLS = ["https://chat.ai.e-infra.cz/api/v1"];
const normaliseBaseUrl = value => String(value ?? "").trim().replace(/\/+$/, "");

const fresh = () => ({
  xp: 0, streak: 0, lastDay: null, dayXp: {}, goal: 50,
  lang: "en", theme: "dark",
  aiKey: "",
  aiBaseUrl: DEFAULT_AI_BASE_URL,
  aiModel: "",
  aiReasoningEffort: "",    // "" = leave it to the model, otherwise "low" | "medium" | "high"
  aiStyle: "concise",       // "concise" | "detailed" | "socratic"
  aiCustomPrompt: "",
  aiAdaptiveQueue: false,   // opt-in: turn follow-up chats into tailored practice questions
  aiQueue: [],              // the queue itself: validated question objects, newest last
  activeModule: "amino",   // "amino" | "genetic": the module the user was last in
  // one-letter amino acid code ("K") or three-letter codon ("AUG") -> { s: strength 0-5, t: time last answered }
  aa: {},
  lessons: {},   // lesson id -> { stars }
  sprint: { best: null },   // letter sprint: best time in ms
  // Anki-style scheduler: deterministic question key -> { reps, intervalDays, ease, dueAt }
  srs: {},
  // topic ids the learner wants in Mixed Practice; null = every available topic is included
  srsTopics: null,
  // deterministic question keys (muteKey) the learner never wants to see again
  mutedQuestions: [],
});

let state = fresh();

export const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && typeof saved === "object") state = { ...fresh(), ...saved };
  } catch (e) { /* storage unavailable or corrupt: start fresh */ }
  // a save written before the Anki scheduler existed has no srs / srsTopics / mutedQuestions
  if (!state.srs || typeof state.srs !== "object" || Array.isArray(state.srs)) state.srs = {};
  if (state.srsTopics !== null && !Array.isArray(state.srsTopics)) state.srsTopics = null;
  if (!Array.isArray(state.mutedQuestions)) state.mutedQuestions = [];
  // a save written before the reasoning-effort setting existed has nothing here; only a string is kept,
  // because js/ai.js drops any value that is not one of the levels it sends
  if (typeof state.aiReasoningEffort !== "string") state.aiReasoningEffort = "";
  // the default AI endpoint moved: follow the move, but keep an address the learner typed themselves
  const baseUrl = typeof state.aiBaseUrl === "string" ? normaliseBaseUrl(state.aiBaseUrl) : "";
  if (!baseUrl || LEGACY_AI_BASE_URLS.some(legacy => normaliseBaseUrl(legacy) === baseUrl)) {
    state.aiBaseUrl = DEFAULT_AI_BASE_URL;
  }
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* keep working without saving */ }
}

export const get = () => state;
export function set(key, value) { state[key] = value; save(); }

// --- modules ----------------------------------------------------------------------------------
export const getModule = () => (MODULES.includes(state.activeModule) ? state.activeModule : "amino");
export function setModule(id) { state.activeModule = MODULES.includes(id) ? id : "amino"; save(); }

export function reset() {
  state = {
    ...fresh(),
    lang: state.lang,
    theme: state.theme,
    activeModule: getModule(),
    aiKey: state.aiKey,
    aiBaseUrl: state.aiBaseUrl,
    aiModel: state.aiModel,
    aiReasoningEffort: state.aiReasoningEffort,
    aiStyle: state.aiStyle,
    aiCustomPrompt: state.aiCustomPrompt,
    aiAdaptiveQueue: Boolean(state.aiAdaptiveQueue),
    // the questions the learner chose to hide, and the topics they picked, are choices, not progress
    srsTopics: Array.isArray(state.srsTopics) ? [...state.srsTopics] : null,
    mutedQuestions: Array.isArray(state.mutedQuestions) ? [...state.mutedQuestions] : [],
  };
  save();
}

// --- amino acid strength and spaced repetition ----------------------------------------------
export const strength = letter => state.aa[letter]?.s ?? 0;
export const seen = letter => Boolean(state.aa[letter]?.t);

export function isDue(letter) {
  const e = state.aa[letter];
  return Boolean(e?.t) && Date.now() - e.t >= REVIEW_AFTER_DAYS[e.s] * DAY;
}

export function recordAnswer(letters, correct) {
  for (const letter of new Set(letters)) {
    const s = strength(letter);
    state.aa[letter] = { s: correct ? Math.min(MAX_STRENGTH, s + 1) : Math.max(0, s - 1), t: Date.now() };
  }
  save();
}

// --- Anki-style SM-2 scheduler for Mixed Practice -----------------------------------------------
// Every question carries a deterministic srsKey, so the same item is scheduled across sessions.
// Four self-ratings: "again" (lapse), "hard", "good", "easy"; the ease factor makes repeated
// "easy" answers push an item exponentially far into the future.
const SRS_START = { reps: 0, intervalDays: 0, ease: 2.5, dueAt: 0 };
const SRS_MIN_EASE = 1.3;
const SRS_MAX_EASE = 3.5;

/** The stored scheduler entry of an item, or the defaults for an unseen one. */
export const srsEntry = key => ({ ...SRS_START, ...(state.srs?.[key] ?? {}) });

/** Unseen items count as due: Mixed Practice shows them first. */
export function isSrsDue(key) {
  const entry = state.srs?.[key];
  return !entry || Date.now() >= (entry.dueAt ?? 0);
}

const round1 = n => Math.round(n * 10) / 10;

/**
 * The next scheduler state for one rating, without touching storage (previewSrs uses it too).
 * @returns {{ reps: number, intervalDays: number, ease: number }}
 */
export function nextSrs(entry, rating) {
  const reps = Math.max(0, Math.floor(Number(entry?.reps) || 0));
  const intervalDays = Math.max(0, Number(entry?.intervalDays) || 0);
  const ease = Math.min(SRS_MAX_EASE, Math.max(SRS_MIN_EASE, Number(entry?.ease) || SRS_START.ease));

  if (rating === "again") {
    // a lapse: back to the start of the ladder and due at once, so the item returns in this session
    return { reps: 0, intervalDays: 0, ease: Math.max(SRS_MIN_EASE, ease - 0.2) };
  }
  if (rating === "hard") {
    const next = reps === 0
      ? { reps: 1, intervalDays: 0.5 }                                   // 12 hours
      : { reps: reps + 1, intervalDays: Math.max(intervalDays + 1, round1(intervalDays * 1.2)) };
    return { ...next, ease: Math.max(SRS_MIN_EASE, ease - 0.15) };
  }
  if (rating === "good") {
    if (reps === 0) return { reps: 1, intervalDays: 1, ease };
    if (reps === 1) return { reps: 2, intervalDays: 4, ease };
    return { reps: reps + 1, intervalDays: Math.max(intervalDays + 1, Math.round(intervalDays * ease)), ease };
  }
  // "easy": 4d -> 10d -> interval * ease * 1.3 ..., and the ease itself grows
  const next = reps === 0
    ? { reps: 1, intervalDays: 4 }
    : reps === 1
      ? { reps: 2, intervalDays: 10 }
      : { reps: reps + 1, intervalDays: Math.max(intervalDays + 2, Math.round(intervalDays * ease * 1.3)) };
  return { ...next, ease: Math.min(SRS_MAX_EASE, ease + 0.15) };
}

/** Store one rating for an item; returns the saved entry (with its new dueAt). */
export function rateSrs(key, rating) {
  if (!key || !["again", "hard", "good", "easy"].includes(rating)) return srsEntry(key);
  const next = nextSrs(srsEntry(key), rating);
  const now = Date.now();
  state.srs = { ...(state.srs ?? {}), [key]: { ...next, dueAt: next.intervalDays === 0 ? now : now + next.intervalDays * DAY } };
  save();
  return state.srs[key];
}

/** "12h", "4d", "28d" — the compact form Anki shows on its rating buttons. */
export function formatInterval(days) {
  const d = Number(days) || 0;
  if (d <= 0) return "< 10m";
  if (d < 1) return `${Math.max(1, Math.round(d * 24))}h`;
  if (d < 365) return `${Math.round(d)}d`;
  return `${round1(d / 365)}y`;
}

/** The next interval every rating would produce, e.g. { again: "< 10m", hard: "12h", good: "1d", easy: "4d" }. */
export function previewSrs(key) {
  const entry = srsEntry(key);
  return {
    again: formatInterval(nextSrs(entry, "again").intervalDays),
    hard: formatInterval(nextSrs(entry, "hard").intervalDays),
    good: formatInterval(nextSrs(entry, "good").intervalDays),
    easy: formatInterval(nextSrs(entry, "easy").intervalDays),
  };
}

// --- questions the learner never wants to see again ----------------------------------------------
// The key is deterministic (built from the question itself in questions.js), so a muted question
// stays muted across sessions and across regenerations of the same round.
export function muteQuestion(key) {
  if (!key || isQuestionMuted(key)) return false;
  state.mutedQuestions = [...(Array.isArray(state.mutedQuestions) ? state.mutedQuestions : []), key];
  save();
  return true;
}

export const isQuestionMuted = key =>
  Boolean(key) && Array.isArray(state.mutedQuestions) && state.mutedQuestions.includes(key);

export function clearMutedQuestions() {
  state.mutedQuestions = [];
  save();
}


export const level = () => 1 + Math.floor(state.xp / XP_PER_LEVEL);
export const levelProgress = () => (state.xp % XP_PER_LEVEL) / XP_PER_LEVEL;
export const todayXp = () => state.dayXp[dayKey()] ?? 0;

export function currentStreak() {
  const yesterday = dayKey(new Date(Date.now() - DAY));
  return state.lastDay === dayKey() || state.lastDay === yesterday ? state.streak : 0;
}

export function addXp(amount) {
  state.xp += amount;
  state.dayXp[dayKey()] = todayXp() + amount;
  const today = dayKey();
  if (state.lastDay !== today) {
    state.streak = currentStreak() + 1;
    state.lastDay = today;
  }
  save();
}

// --- lessons ----------------------------------------------------------------------------------
export const lessonDone = id => Boolean(state.lessons[id]);
export const lessonStars = id => state.lessons[id]?.stars ?? 0;
export function completeLesson(id, stars) {
  state.lessons[id] = { stars: Math.max(stars, lessonStars(id)) };
  save();
}

// --- letter sprint -------------------------------------------------------------------------------
// stores a finished round; returns true if it beat an earlier best time
export function finishSprint(ms) {
  const { best } = state.sprint;
  state.sprint = { best: best == null ? ms : Math.min(best, ms) };
  save();
  return best != null && ms < best;
}

// --- the opt-in queue of AI-tailored practice questions ------------------------------------------
// The items come from a language model, so nothing is trusted: every object is validated here and a
// malformed one is dropped instead of being allowed to break a lesson later.
export const aiQuestions = () => (Array.isArray(state.aiQueue) ? state.aiQueue : []);

const newAiId = () => {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `ai-${uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`}`;
};

function validAiQuestion(item) {
  if (!item || typeof item !== "object") return null;
  const prompt = String(item.prompt ?? "").trim();
  const explain = String(item.explain ?? "").trim();
  if (!prompt || !explain) return null;
  const options = (Array.isArray(item.options) ? item.options : [])
    .map(option => String(option ?? "").trim()).filter(Boolean);
  if (options.length < 2 || options.length > 4 || new Set(options).size !== options.length) return null;
  const correctIndex = Number(item.correctIndex);
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) return null;
  const big = item.big == null ? null : String(item.big).trim() || null;
  const topicTag = String(item.topicTag ?? "").trim() || prompt.split(/\s+/).slice(0, 3).join(" ");
  return { id: null, prompt, big, options, correctIndex, explain, topicTag, createdAt: 0 };
}

/** Append validated questions, newest last; the oldest are dropped once the queue is full. */
export function enqueueAiQuestions(items) {
  const previous = aiQuestions();
  const known = new Set(previous.map(q => q.id));
  const added = [];
  for (const item of Array.isArray(items) ? items : []) {
    const question = validAiQuestion(item);
    if (!question) continue;
    const wanted = typeof item.id === "string" ? item.id.trim() : "";
    question.id = wanted && !known.has(wanted) ? wanted : newAiId();
    question.createdAt = Number(item.createdAt) > 0 ? Number(item.createdAt) : Date.now();
    known.add(question.id);
    added.push(question);
  }
  if (!added.length) return 0;
  state.aiQueue = [...previous, ...added].slice(-AI_QUEUE_MAX);
  save();
  return state.aiQueue.filter(q => added.includes(q)).length;
}

export function removeAiQuestion(id) {
  const queue = aiQuestions();
  const kept = queue.filter(q => q.id !== id);
  if (kept.length === queue.length) return false;
  state.aiQueue = kept;
  save();
  return true;
}

export function clearAiQueue() {
  state.aiQueue = [];
  save();
}

