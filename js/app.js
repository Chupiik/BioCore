// ?v= on every local module import is a cache-busting tag shared by index.html and all js/*.js files:
// the browser must never mix a new entry file with a stale cached module. Bump it everywhere at once.
import * as store from "./store.js?v=20261206a";
import { fetchModels, generateTailoredQuestions, sendChat } from "./ai.js?v=20261206a";
import { t, setLang, getLang, LANGS, nameOf } from "./i18n.js?v=20261206a";
import {
  AMINO_UNITS, GENETIC_UNITS, BASES, CHEM, CODONS, GENETIC_CODE, START_CODON,
  aiQueueQuestion, buildAnkiRound, codonsOf, createGenerator, getPracticeTopics,
  prettyFormula, topicSrsPrefix, translate,
} from "./questions.js?v=20261206a";
import { drawStructure } from "./structure.js?v=20261206a";
import { createSprint } from "./sprint.js?v=20261206a";

const app = document.getElementById("app");
const XP_CORRECT = 10;
const XP_RETRY = 4;
const ROUND_SIZE = 10;
const XP_SPRINT = 2;            // per amino acid answered right at the first try
const NODE_OFFSETS = [0, 36, 60, 36, 0, -36, -60, -36];

let aas = [];
let byOne = {};             // one-letter code -> amino acid record (filled by init)
let view = "home";          // home | lesson | result | wheel | translate | sprint
let session = null;
let ui = null;              // handlers of the question on screen (used by the keyboard)
let cancelTutorChat = null; // aborts and detaches the active question's AI request

// --- tiny DOM helper -------------------------------------------------------------------------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

const ICONS = {
  flame: '<path fill="currentColor" d="M12 2c.8 3.2-1 4.8-2.4 6.6C8.2 10.4 8 12.3 9.4 14c-1.5-.3-2.6-1.6-2.7-3.2C4.9 12.6 4 14.7 5 17.4A7 7 0 0 0 19 16c0-3.6-2.6-5.6-3.8-7.8-.9 1-1.3 1.5-1.9 2.1.4-3-.5-5.6-1.3-8.3z"/>',
  bolt: '<path fill="currentColor" d="M13 2 4.5 13.5H11L10 22l9-12h-6.5z"/>',
  check: '<path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7"/>',
  x: '<path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/>',
  lock: '<path fill="currentColor" d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0h6V8a3 3 0 0 0-6 0z"/>',
  star: '<path fill="currentColor" d="M12 2.5l2.9 6.2 6.8.8-5 4.7 1.4 6.7-6.1-3.4-6.1 3.4 1.4-6.7-5-4.7 6.8-.8z"/>',
  sun: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 4V2m0 20v-2M4 12H2m20 0h-2M6 6 4.6 4.6M19.4 19.4 18 18M6 18l-1.4 1.4M19.4 4.6 18 6"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  moon: '<path fill="currentColor" d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
  back: '<path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M15 4.5 7.5 12l7.5 7.5"/>',
  wheel: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="4.5" r="2.2" fill="currentColor"/><circle cx="19.5" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="19.5" r="2.2" fill="currentColor"/><circle cx="4.5" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
  dna: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M8 3c0 6 8 6 8 12s-8 6-8 6M16 3c0 6-8 6-8 12s8 6 8 6"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9.3 7.5h5.4M9.3 12h5.4M9.3 16.5h5.4"/>',
  ai: '<rect x="4" y="7" width="16" height="13" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 3v4M8 12v2m8-2v2M9 17h6M2 11v4m20-4v4"/>',
  eyeOff: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M3.5 3.5l17 17"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M10.6 6.2A10 10 0 0 1 12 6c5.2 0 9 6 9 6a17 17 0 0 1-3 3.5M6.3 7.9A17 17 0 0 0 3 12s3.8 6 9 6a9.4 9.4 0 0 0 4-.9"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  shuffle: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 7h4l10 10h4M3 17h4L17 7h4M18 3l3 4-3 4M18 13l3 4-3 4"/>',
};
function icon(name, size = 18) {
  const span = document.createElement("span");
  span.className = "icon";
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}

// --- Markdown for the AI tutor -----------------------------------------------------------------------
// The tutor answers in Markdown (**bold**, `AUG`, "- " lists ...). The text is escaped *first*, so a
// model can never inject HTML or a script: the only tags below are the ones this code builds itself.
const escapeHtml = text => String(text ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// an underscore inside a word ("e_INFRA") must not turn into italics, a real "_word_" must
const wordUnderscore = (whole, offset, match) =>
  /[\w]/.test(whole[offset - 1] ?? " ") || /[\w]/.test(whole[offset + match.length] ?? " ");

function applyEmphasis(text, pattern, tag, guarded = false) {
  return text.replace(new RegExp(pattern, "g"), (match, inner, offset, whole) =>
    (guarded && wordUnderscore(whole, offset, match) ? match : `<${tag}>${inner}</${tag}>`));
}

// inline code first (it must survive bold/italic untouched), then bold, then italic
function inlineMarkdown(value) {
  const codes = [];
  let text = value.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000C${codes.length - 1}\u0000`;
  });
  text = applyEmphasis(text, "\\*\\*([^*]+)\\*\\*", "strong");
  text = applyEmphasis(text, "__([^_]+)__", "strong");
  text = applyEmphasis(text, "\\*([^*]+)\\*", "em");
  text = applyEmphasis(text, "_([^_]+)_", "em", true);
  return text.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

/**
 * Markdown -> safe HTML: fenced code, inline code, bold/italic, headings, bullet and numbered lists,
 * paragraphs and line breaks. Exported so js/tests.js can check it without the app around it.
 */
export function renderMarkdown(md) {
  const blocks = [];
  // 1. escape everything, 2. lift fenced code out of the document so it is never parsed as Markdown
  let text = escapeHtml(md).replace(/```[^\n`]*\n?([\s\S]*?)```/g, (_, code) => {
    blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });

  const out = [], paragraph = [];
  let list = null;
  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${paragraph.join("<br>")}</p>`);
    paragraph.length = 0;
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) { flushParagraph(); closeList(); continue; }
    if (/^\u0000B\d+\u0000$/.test(line)) { flushParagraph(); closeList(); out.push(line); continue; }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) { flushParagraph(); closeList(); out.push(`<h4>${inlineMarkdown(heading[1])}</h4>`); continue; }
    const bullet = line.match(/^[-*•+]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
      out.push(`<li>${inlineMarkdown(bullet[1])}</li>`);
      continue;
    }
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
      out.push(`<li>${inlineMarkdown(numbered[1])}</li>`);
      continue;
    }
    closeList();
    paragraph.push(inlineMarkdown(line));
  }
  flushParagraph();
  closeList();
  return out.join("").replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
}

// --- helpers ---------------------------------------------------------------------------------------
const progressOf = () => ({ strength: l => store.strength(l), due: l => store.isDue(l) });
const isMuted = key => store.isQuestionMuted(key);
const makeGen = () => createGenerator({ aas, progress: progressOf(), muted: isMuted });
const tileOrder = () => [...aas].sort((a, b) => CHEM.indexOf(a.imgt_chemical) - CHEM.indexOf(b.imgt_chemical) || a.one.localeCompare(b.one));

// --- mixed practice (Anki SRS): topics, due counter, cards ---------------------------------------
const practiceTopics = () => getPracticeTopics(store.aiQuestions().length);

/** Topic ids the learner enabled; stored null means "every topic that exists right now". */
function enabledTopics() {
  const all = practiceTopics().map(topic => topic.id);
  const saved = store.get().srsTopics;
  if (!Array.isArray(saved)) return all;
  return all.filter(id => saved.includes(id));
}

/** How many scheduled items of the enabled topics are due (unseen items are not counted). */
function ankiDueCount(enabledIds) {
  const srs = store.get().srs ?? {};
  const prefixes = new Set(enabledIds.map(topicSrsPrefix));
  const now = Date.now();
  return Object.entries(srs)
    .filter(([key, entry]) => (entry?.dueAt ?? 0) <= now && [...prefixes].some(prefix => key.startsWith(prefix)))
    .length;
}

/** The current interval of an item in the learner's own units, for the badge in a mixed round. */
function intervalText(days) {
  const d = Number(days) || 0;
  if (d <= 0) return t("intervalSoon");
  if (d < 1) return t("intervalHours", { n: Math.max(1, Math.round(d * 24)) });
  if (d < 365) return t("intervalDays", { n: Math.round(d) });
  return t("intervalYears", { n: Math.round(d / 36.5) / 10 });
}

// --- modules -----------------------------------------------------------------------------------------
const activeModule = () => store.getModule();
const isGenetic = () => activeModule() === "genetic";
const unitsOf = () => (isGenetic() ? GENETIC_UNITS : AMINO_UNITS);

function stopTutorChat() {
  if (cancelTutorChat) cancelTutorChat();
  cancelTutorChat = null;
}

function switchModule(id) {
  if (activeModule() === id) return;
  stopTutorChat();
  store.setModule(id);
  session = null; ui = null; view = "home";
  render();
}

const unlocked = (unit, i) => i === 0 || store.lessonDone(unit.lessons[i - 1].id);
function nextLesson() {
  const units = unitsOf();
  for (const unit of units) for (let i = 0; i < unit.lessons.length; i++)
    if (!store.lessonDone(unit.lessons[i].id) && unlocked(unit, i)) return unit.lessons[i];
  return units[0].lessons[0];
}

// Spaced repetition keys: the one-letter amino acid code, or the three-letter codon in the other module.
function reviewPool() {
  if (isGenetic()) {
    const due = CODONS.filter(c => store.isDue(c));
    const pool = due.slice();
    if (pool.length < 4) {
      const weakest = CODONS.filter(c => store.seen(c) && !pool.includes(c))
        .sort((a, b) => store.strength(a) - store.strength(b));
      pool.push(...weakest.slice(0, 4 - pool.length));
    }
    return { pool, due: due.length, any: CODONS.some(c => store.seen(c)) };
  }
  const due = aas.filter(a => store.isDue(a.one));
  const pool = due.slice();
  if (pool.length < 4) {
    const weakest = aas.filter(a => store.seen(a.one) && !pool.includes(a))
      .sort((a, b) => store.strength(a.one) - store.strength(b.one));
    pool.push(...weakest.slice(0, 4 - pool.length));
  }
  return { pool, due: due.length, any: aas.some(a => store.seen(a.one)) };
}
const pips = s => h("span", { class: "pips" }, [1, 2, 3, 4, 5].map(i => h("i", { class: i <= s ? "on" : "" })));

function applyTheme() { document.documentElement.dataset.theme = store.get().theme; }

// --- shared pieces -----------------------------------------------------------------------------------
function chip(iconName, value, text) {
  return h("span", { class: `chip ${iconName}` }, icon(iconName, 16), h("b", {}, String(value)), text ? h("span", { class: "muted" }, text) : null);
}

function langSwitch() {
  return h("div", { class: "seg", role: "group", "aria-label": "Language" },
    LANGS.map(l => h("button", {
      class: l === getLang() ? "on" : "", onclick: () => { setLang(l); store.set("lang", l); render(); },
    }, l === "cs" ? "CZ" : l.toUpperCase())));
}

function themeButton() {
  return h("button", {
    class: "icon-btn", "aria-label": "Theme",
    onclick: () => { store.set("theme", store.get().theme === "dark" ? "light" : "dark"); applyTheme(); render(); },
  }, icon(store.get().theme === "dark" ? "sun" : "moon", 20));
}

function syncAiButtons() {
  document.querySelectorAll(".ai-settings-btn").forEach(button =>
    button.classList.toggle("configured", Boolean(store.get().aiKey)));
}

function aiSettingsButton() {
  return h("button", {
    class: `icon-btn ai-settings-btn${store.get().aiKey ? " configured" : ""}`,
    "aria-label": t("aiSettings"), title: t("aiSettings"), onclick: openAiSettings,
  }, icon("ai", 20), h("i", { class: "ai-dot", "aria-hidden": "true" }));
}

function openAiSettings() {
  const previousFocus = document.activeElement;
  const config = { ...store.get() };
  let overlay;
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onEsc);
    if (previousFocus?.isConnected) previousFocus.focus();
  };
  const onEsc = e => { if (e.key === "Escape") { e.preventDefault(); close(); } };
  const field = (id, label, control, note) => h("div", { class: "ai-field" },
    h("label", { for: id }, label), control, note ?? null);
  const status = h("p", { class: "ai-status muted", role: "status", "aria-live": "polite" });
  const setStatus = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle("error", error);
  };

  const keyInput = h("input", {
    id: "ai-key", class: "ai-control", type: "password", value: config.aiKey,
    autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    oninput: () => { store.set("aiKey", keyInput.value.trim()); syncAiButtons(); syncAdaptive(); },
  });
  const visibilityButton = h("button", {
    class: "btn ai-small", type: "button", onclick: () => {
      const show = keyInput.type === "password";
      keyInput.type = show ? "text" : "password";
      visibilityButton.textContent = t(show ? "aiHideKey" : "aiShowKey");
    },
  }, t("aiShowKey"));
  const clearButton = h("button", {
    class: "btn ai-small", type: "button", onclick: () => {
      keyInput.value = "";
      store.set("aiKey", "");
      syncAiButtons();
      syncAdaptive();
      keyInput.focus();
    },
  }, t("aiClearKey"));

  const manualModel = h("input", {
    id: "ai-model-manual", class: "ai-control", type: "text", value: config.aiModel,
    placeholder: t("aiManualModelPlaceholder"), autocomplete: "off", spellcheck: "false",
    oninput: () => store.set("aiModel", manualModel.value.trim()),
  });
  const modelSelect = h("select", {
    id: "ai-model", class: "ai-control", disabled: true,
    onchange: () => {
      store.set("aiModel", modelSelect.value);
      manualModel.value = modelSelect.value;
    },
  }, h("option", { value: config.aiModel }, config.aiModel || t("aiLoadModels")));
  const loadModelsButton = h("button", { class: "btn ai-small", type: "button", onclick: loadModels }, t("aiLoadModels"));

  async function loadModels() {
    const key = keyInput.value.trim(), baseUrl = endpointInput.value.trim();
    store.set("aiKey", key);
    store.set("aiBaseUrl", baseUrl);
    syncAiButtons();
    syncAdaptive();
    if (!key) { setStatus(t("aiKeyRequired"), true); keyInput.focus(); return; }
    if (!baseUrl) { setStatus(t("aiBaseRequired"), true); endpointInput.focus(); return; }
    loadModelsButton.disabled = true;
    loadModelsButton.textContent = t("aiLoadingModels");
    setStatus("");
    try {
      const models = await fetchModels(key, baseUrl);
      const selected = store.get().aiModel || models[0] || "";
      const choices = [...models];
      if (selected && !choices.includes(selected)) choices.unshift(selected);
      modelSelect.replaceChildren(...choices.map(id => h("option", { value: id, selected: id === selected }, id)));
      modelSelect.disabled = !choices.length;
      manualModel.value = selected;
      store.set("aiModel", selected);
      setStatus(models.length ? t("aiModelCount", { n: models.length }) : t("aiNoModels"));
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      loadModelsButton.disabled = false;
      loadModelsButton.textContent = t("aiLoadModels");
    }
  }

  const styleDescription = h("p", { class: "ai-note muted" });
  const styleSelect = h("select", {
    id: "ai-style", class: "ai-control",
    onchange: () => {
      store.set("aiStyle", styleSelect.value);
      const suffix = styleSelect.value[0].toUpperCase() + styleSelect.value.slice(1);
      styleDescription.textContent = t(`aiStyle${suffix}Desc`);
    },
  }, ["concise", "detailed", "socratic"].map(style => {
    const suffix = style[0].toUpperCase() + style.slice(1);
    return h("option", { value: style, selected: config.aiStyle === style }, t(`aiStyle${suffix}`));
  }));
  styleDescription.textContent = t(`aiStyle${config.aiStyle[0].toUpperCase() + config.aiStyle.slice(1)}Desc`);
  const customPrompt = h("textarea", {
    id: "ai-custom", class: "ai-control", rows: "3", placeholder: t("aiCustomPromptPlaceholder"),
    oninput: () => store.set("aiCustomPrompt", customPrompt.value),
  });
  customPrompt.value = config.aiCustomPrompt;
  const endpointInput = h("input", {
    id: "ai-endpoint", class: "ai-control", type: "url", value: config.aiBaseUrl,
    autocomplete: "off", spellcheck: "false",
    oninput: () => store.set("aiBaseUrl", endpointInput.value),
  });

  // Opt-in: the feature only runs with a key (and a model), so it is disabled until a key is entered.
  const adaptiveToggle = h("input", {
    id: "ai-adaptive", class: "ai-checkbox", type: "checkbox",
    onchange: () => store.set("aiAdaptiveQueue", adaptiveToggle.checked),
  });
  adaptiveToggle.checked = Boolean(config.aiAdaptiveQueue);
  const adaptiveNote = h("p", { class: "ai-note muted" });
  function syncAdaptive() {
    const hasKey = Boolean(store.get().aiKey);
    adaptiveToggle.disabled = !hasKey;
    adaptiveNote.textContent = hasKey ? t("aiAdaptiveQueueHint") : t("aiAdaptiveQueueNeedsKey");
  }
  syncAdaptive();

  overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet ai-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "ai-settings-title" },
      h("button", { class: "icon-btn close", type: "button", "aria-label": t("close"), onclick: close }, icon("x", 20)),
      h("div", { class: "sheet-head" }, h("div", {},
        h("h2", { id: "ai-settings-title" }, t("aiSettings")), h("p", { class: "muted" }, t("aiSettingsIntro")))),
      h("div", { class: "ai-form" },
        field("ai-key", t("aiApiKey"), h("div", { class: "ai-input-row" }, keyInput, visibilityButton, clearButton),
          h("p", { class: "ai-note muted" }, t("aiLocalOnly"))),
        field("ai-model", t("aiModel"), h("div", { class: "ai-input-row" }, loadModelsButton, modelSelect), status),
        field("ai-model-manual", t("aiManualModel"), manualModel),
        field("ai-style", t("aiStyle"), styleSelect, styleDescription),
        field("ai-custom", t("aiCustomPrompt"), customPrompt),
        h("div", { class: "ai-field" },
          h("label", { class: "ai-toggle", for: "ai-adaptive" }, adaptiveToggle, h("span", {}, t("aiAdaptiveQueue"))),
          adaptiveNote),
        field("ai-endpoint", t("aiBaseUrl"), endpointInput))));
  document.addEventListener("keydown", onEsc);
  document.body.append(overlay);
  keyInput.focus();
}

function moduleSwitch() {
  return h("div", { class: "seg mods", role: "tablist", "aria-label": t("modules") },
    [["amino", "mod_amino"], ["genetic", "mod_genetic"]].map(([id, key]) => h("button", {
      class: activeModule() === id ? "on" : "", role: "tab", "aria-selected": activeModule() === id ? "true" : "false",
      onclick: () => switchModule(id),
    }, t(key))));
}

function header() {
  return h("header", { class: "top" },
    h("div", { class: "brand" }, h("span", { class: "logo" }, "B"), h("div", {}, h("b", {}, "BioCore"), h("span", { class: "muted" }, t("tagline")))),
    h("div", { class: "chips" },
      chip("flame", store.currentStreak(), t("days")), chip("bolt", store.get().xp, t("xp")),
      h("span", { class: "chip" }, `${t("level")} ${store.level()}`)),
    h("div", { class: "tools" }, moduleSwitch(), langSwitch(), themeButton(), aiSettingsButton()));
}

function backHome() { stopTutorChat(); view = "home"; render(); }

// header for the standalone tool views (codon wheel, translate & mutate)
function toolHeader(titleKey, subtitleKey) {
  return h("header", { class: "top" },
    h("div", { class: "toolbar" },
      h("button", { class: "icon-btn", "aria-label": t("back"), onclick: backHome }, icon("back", 20)),
      h("div", {}, h("b", {}, t(titleKey)), h("span", { class: "muted" }, t(subtitleKey)))),
    h("div", { class: "tools" }, langSwitch(), themeButton(), aiSettingsButton()));
}

// --- home ----------------------------------------------------------------------------------------------
function goalCard() {
  const goal = store.get().goal, today = store.todayXp();
  const frac = Math.min(1, today / goal), C = 2 * Math.PI * 34;
  const ring = h("div", { class: "ring" });
  ring.innerHTML = `<svg viewBox="0 0 80 80" width="84" height="84"><circle cx="40" cy="40" r="34" class="track"/>
    <circle cx="40" cy="40" r="34" class="fill" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}" transform="rotate(-90 40 40)"/></svg>`;
  ring.append(h("b", {}, `${Math.min(today, goal)}`));
  const { pool, due, any } = reviewPool();
  const lesson = nextLesson();
  return h("section", { class: "card goal" },
    ring,
    h("div", { class: "goal-text" },
      h("h2", {}, today >= goal ? t("goalDone") : t("goal")),
      h("p", { class: "muted" }, `${today} / ${goal} ${t("xp")}`)),
    h("div", { class: "goal-actions" },
      h("button", { class: "btn primary", onclick: () => startSession(lesson) }, `${t("cont")} · ${t(lesson.title)}`),
      h("button", { class: "btn", disabled: !any, onclick: () => startSession({ id: "review", title: "review", plan: isGenetic() ? "codonreview" : "review", pool }) },
        any ? (due ? `${t("review")} · ${due}` : t("review")) : t("reviewNone"))));
}

function collection() {
  const tiles = tileOrder().map(a => {
    const s = store.strength(a.one);
    return h("button", {
      class: `tile${s === 0 ? " dim" : ""}`, style: `--c: var(--c-${a.imgt_chemical})`, onclick: () => openCard(a),
      "aria-label": `${nameOf(a)} (${a.three}, ${a.one})`,
    }, store.isDue(a.one) ? h("i", { class: "due" }) : null, h("span", { class: "tl-one" }, a.one), h("span", { class: "tl-three" }, a.three), pips(s));
  });
  const legend = CHEM.map(c => h("span", { class: "key", style: `--c: var(--c-${c})` }, h("i"), t("chem_" + c)));
  return h("section", { class: "block" },
    h("h2", {}, t("collection")), h("p", { class: "muted" }, t("collectionHint")),
    h("div", { class: "tiles" }, tiles), h("div", { class: "legend" }, legend));
}

function lessonNode(unit, lesson, i) {
  const open = unlocked(unit, i), done = store.lessonDone(lesson.id), stars = store.lessonStars(lesson.id);
  const isNext = !done && open && nextLesson().id === lesson.id;
  return h("button", {
    class: `node ${done ? "done" : open ? "open" : "locked"}${isNext ? " next" : ""}`, style: `--off:${NODE_OFFSETS[i % NODE_OFFSETS.length]}px`,
    disabled: !open, title: open ? t(lesson.title) : t("locked"), onclick: () => startSession(lesson),
  }, h("span", { class: "circle" }, done ? icon("check", 26) : open ? String(i + 1) : icon("lock", 22)),
  h("span", { class: "nlabel" }, t(lesson.title)),
  done ? h("span", { class: "stars" }, [1, 2, 3].map(n => h("span", { class: n <= stars ? "on" : "" }, icon("star", 13)))) : null);
}

function path() {
  return h("section", { class: "block" }, h("h2", {}, t("path")),
    unitsOf().map((unit, n) => {
      const doneCount = unit.lessons.filter(l => store.lessonDone(l.id)).length;
      return h("div", { class: "unit" },
        h("div", { class: "unit-head" }, h("span", { class: "unit-n" }, String(n + 1)),
          h("div", {}, h("b", {}, t(unit.id)), h("p", { class: "muted" }, t(unit.id + "d"))),
          h("span", { class: "unit-count" }, `${doneCount}/${unit.lessons.length}`)),
        h("div", { class: "nodes" }, unit.lessons.map((l, i) => lessonNode(unit, l, i))));
    }));
}

// entry points to the interactive tools of the active module
function toolsBlock() {
  const card = (iconName, titleKey, descKey, onClick) => h("button", { class: "toolcard", onclick: onClick },
    h("span", { class: "toolcard-icon" }, icon(iconName, 22)),
    h("div", {}, h("b", {}, t(titleKey)), h("span", { class: "muted" }, t(descKey))));
  return h("section", { class: "block" }, h("h2", {}, t("tools")),
    h("div", { class: "toolcards" }, isGenetic()
      ? [card("wheel", "tool_wheel", "tool_wheel_d", openWheel), card("dna", "tool_translate", "tool_translate_d", openTranslate)]
      : card("bolt", "tool_sprint", "tool_sprint_d", openSprint)));
}

// --- tailored practice queue (opt-in) ----------------------------------------------------------
// The AI saves plain data; questions.js turns it into the shape the renderer already knows, with the
// stable keys a mixed round and "do not ask again" need.
function startAiQueue(items) {
  const questions = items.map(aiQueueQuestion).filter(q => !store.isQuestionMuted(q.muteKey));
  if (!questions.length) return;
  startSession({ id: "ai-queue", title: "aiQueueTitle", plan: "aiqueue", questions });
}

function aiQueueBlock() {
  const queue = store.aiQuestions();
  if (!queue.length) return null;
  const row = item => h("div", { class: "queue-item" },
    h("div", { class: "queue-text" },
      h("b", { class: "queue-tag" }, item.topicTag),
      h("p", {}, item.prompt),
      item.big ? h("span", { class: "queue-big" }, item.big) : null),
    h("div", { class: "queue-actions" },
      h("button", { class: "btn ai-small", type: "button", onclick: () => startAiQueue([item]) }, t("aiQueuePractise")),
      h("button", {
        class: "link queue-skip", type: "button", title: t("aiQueueSkipHint"),
        onclick: () => { store.removeAiQuestion(item.id); render(); },
      }, t("aiQueueSkip"))));
  return h("section", { class: "block ai-queue" },
    h("div", { class: "queue-head" },
      h("div", {}, h("h2", {}, t("aiQueueTitle")), h("p", { class: "muted" }, t("aiQueueHint", { n: queue.length }))),
      h("button", {
        class: "btn ai-small", type: "button",
        onclick: () => { if (confirm(t("aiQueueClearConfirm"))) { store.clearAiQueue(); render(); } },
      }, t("aiQueueClear"))),
    // newest first, so the question from the latest chat is the one on top
    h("div", { class: "queue-list" }, queue.slice().reverse().map(row)),
    h("button", { class: "btn primary", type: "button", onclick: () => startAiQueue(queue) }, t("aiQueuePractiseAll")));
}

// --- mixed practice (Anki SRS): home card and Practice Menu -------------------------------------
function startAnki() {
  if (!enabledTopics().length) return;
  startSession({ id: "anki", title: "ankiTitle", plan: "anki" });
}

function ankiBlock() {
  const topics = practiceTopics();
  const enabled = enabledTopics();
  const due = ankiDueCount(enabled);
  return h("section", { class: "card anki" },
    h("span", { class: "anki-icon" }, icon("shuffle", 22)),
    h("div", { class: "anki-text" },
      h("h2", {}, t("ankiTitle")),
      h("p", { class: "muted" }, t("ankiHint", { due, n: enabled.length }))),
    h("div", { class: "anki-actions" },
      h("button", {
        class: "btn primary", type: "button", disabled: !topics.length || !enabled.length, onclick: startAnki,
      }, t("startPractice")),
      h("button", { class: "btn", type: "button", onclick: openPracticeMenu }, t("ankiTopics"))));
}

// Turns the stored list of enabled topics into a checkbox list; every click is saved immediately.
function openPracticeMenu() {
  const topics = practiceTopics();
  const enabled = new Set(enabledTopics());
  const previousFocus = document.activeElement;
  let overlay;
  const close = (rerender = true) => {
    overlay.remove();
    document.removeEventListener("keydown", onEsc);
    if (previousFocus?.isConnected) previousFocus.focus();
    if (rerender) render();
  };
  const onEsc = e => { if (e.key === "Escape") { e.preventDefault(); close(); } };

  const persist = () => store.set("srsTopics", topics.filter(topic => enabled.has(topic.id)).map(topic => topic.id));
  const startButton = h("button", {
    class: "btn primary big", type: "button", disabled: enabled.size === 0,
    onclick: () => { close(false); startAnki(); },
  }, t("startPractice"));

  const rows = [];
  const topicRow = topic => {
    const id = `topic-${topic.id.replace(/[^a-z0-9-]/gi, "-")}`;
    const box = h("input", {
      class: "ai-checkbox", type: "checkbox", id,
      onchange: () => {
        box.checked ? enabled.add(topic.id) : enabled.delete(topic.id);
        persist();
        startButton.disabled = enabled.size === 0;
      },
    });
    box.checked = enabled.has(topic.id);
    rows.push({ box, topic });
    return h("label", { class: "practice-topic", for: id }, box,
      h("span", { class: "practice-name" }, t(topic.label)),
      topic.count ? h("span", { class: "practice-count muted" }, String(topic.count)) : null);
  };

  const group = (titleKey, list) => (list.length
    ? h("div", { class: "practice-group" }, h("h3", {}, titleKey), list.map(topicRow))
    : null);

  const setAll = on => () => {
    enabled.clear();
    if (on) topics.forEach(topic => enabled.add(topic.id));
    rows.forEach(({ box }) => { box.checked = on; });
    persist();
    startButton.disabled = enabled.size === 0;
  };

  const muted = store.get().mutedQuestions ?? [];
  const restore = muted.length
    ? h("button", {
      class: "link practice-restore", type: "button",
      onclick: () => { if (confirm(t("restoreMutedConfirm"))) { store.clearMutedQuestions(); close(); } },
    }, t("restoreMuted", { n: muted.length }))
    : null;

  overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet practice-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "practice-title" },
      h("button", { class: "icon-btn close", type: "button", "aria-label": t("close"), onclick: () => close() }, icon("x", 20)),
      h("div", { class: "sheet-head" }, h("div", {},
        h("h2", { id: "practice-title" }, t("ankiMenuTitle")), h("p", { class: "muted" }, t("ankiMenuIntro")))),
      h("div", { class: "practice-bulk" },
        h("button", { class: "btn ai-small", type: "button", onclick: setAll(true) }, t("selectAll")),
        h("button", { class: "btn ai-small", type: "button", onclick: setAll(false) }, t("deselectAll"))),
      h("div", { class: "practice-groups" },
        group(t("mod_amino"), topics.filter(topic => topic.group === "amino")),
        group(t("mod_genetic"), topics.filter(topic => topic.group === "genetic")),
        group(t("ankiGroupAi"), topics.filter(topic => topic.group === "ai"))),
      h("div", { class: "practice-foot" }, restore, startButton)));
  document.addEventListener("keydown", onEsc);
  document.body.append(overlay);
  startButton.focus();
}

function renderHome() {
  window.scrollTo(0, 0);
  const muted = store.get().mutedQuestions ?? [];
  app.replaceChildren(h("div", { class: "page" }, header(), goalCard(), ankiBlock(), aiQueueBlock(),
    toolsBlock(), isGenetic() ? null : collection(), path(),
    h("footer", { class: "foot" }, h("p", { class: "muted" }, t(isGenetic() ? "sourcesGenetic" : "sources")),
      h("div", { class: "foot-links" },
        h("button", { class: "link", onclick: () => { if (confirm(t("resetConfirm"))) { store.reset(); render(); } } }, t("reset")),
        muted.length
          ? h("button", {
            class: "link", onclick: () => { if (confirm(t("restoreMutedConfirm"))) { store.clearMutedQuestions(); render(); } },
          }, t("restoreMuted", { n: muted.length }))
          : null))));
}

// --- amino acid card ---------------------------------------------------------------------------------------
function openCard(a) {
  const close = () => { overlay.remove(); document.removeEventListener("keydown", onEsc); };
  const onEsc = e => { if (e.key === "Escape") close(); };
  const row = (k, v) => h("div", { class: "kv" }, h("span", { class: "muted" }, t(k)), h("b", {}, v));
  const pka = a.side_chain_pka;
  const host = h("div", { class: "structure-host" });
  const others = ["en", "cs", "sk"].filter(l => l !== getLang()).map(l => (l === "en" ? a.name : l === "cs" ? a.name_cs : a.name_sk));
  const overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet", role: "dialog", "aria-modal": "true", style: `--c: var(--c-${a.imgt_chemical})` },
      h("button", { class: "icon-btn close", "aria-label": t("close"), onclick: close }, icon("x", 20)),
      h("div", { class: "sheet-head" }, h("span", { class: "badge" }, a.one),
        h("div", {}, h("h2", {}, nameOf(a)), h("p", { class: "muted" }, `${a.three} · ${others.join(" · ")}`))),
      host,
      h("div", { class: "kvs" },
        row("cardFormula", prettyFormula(a.formula)), row("cardMass", `${a.mass.toFixed(2)} g/mol`),
        row("cardKd", String(a.kyte_doolittle).replace("-", "−")), row("cardChem", t("chem_" + a.imgt_chemical)),
        row("cardHydro", t("hydro_" + a.imgt_hydropathy)), row("cardCharge", t("charge_" + a.imgt_charge)),
        row("cardPka", pka ? String(pka.value) : t("cardNone")), row("cardNutrition", t("nutrition_" + a.nutrition))),
      h("div", { class: "kv" }, h("span", { class: "muted" }, t("cardStrength")), pips(store.strength(a.one))),
      h("a", { class: "pubchem", href: `https://pubchem.ncbi.nlm.nih.gov/compound/${a.pubchem_cid}`, target: "_blank", rel: "noopener" }, "PubChem CID " + a.pubchem_cid)));
  document.addEventListener("keydown", onEsc);
  document.body.append(overlay);
  drawStructure(host, a.smiles);
}

// --- lesson ----------------------------------------------------------------------------------------------------
function startSession(lesson) {
  stopTutorChat();
  // a lesson builds its questions from the generator, a mixed round mixes every enabled topic, and the
  // tailored-practice queue hands them in ready-made
  const questions = Array.isArray(lesson.questions)
    ? lesson.questions
    : lesson.plan === "anki"
      ? buildAnkiRound({
        aas, progress: progressOf(), enabledTopicIds: enabledTopics(), aiQueue: store.aiQuestions(),
        srsState: store.get().srs, muted: isMuted, n: ROUND_SIZE,
      })
      : makeGen().buildRound(lesson, ROUND_SIZE);
  // every question of the round may have been hidden: there is nothing to practise, so stay home
  if (!questions.length) { session = null; ui = null; view = "home"; render(); return; }
  session = { lesson, queue: questions, total: questions.length, done: 0, firstTotal: 0, firstCorrect: 0, xp: 0 };
  view = "lesson";
  render();
}

function quit() {
  if (!confirm(t("quitConfirm"))) return;
  stopTutorChat();
  session = null; ui = null; view = "home"; render();
}

function recordResult(q, correct, wrongIds = new Set()) {
  // q.keys are the spaced-repetition keys: one-letter codes for amino acids, codons in the genetic module
  const keys = q.keys ?? q.aas ?? [];
  if (!q.retry) {
    session.firstTotal += 1;
    if (correct) session.firstCorrect += 1;
  }
  // A mixed round has its own scheduler: XP comes from the 4-button rating and the old per-letter
  // strength would only fight with the SM-2 intervals, so it is left alone there.
  if (session.lesson.plan === "anki") return;
  if (!q.retry) {
    if (q.type === "match") keys.forEach(id => store.recordAnswer([id], !wrongIds.has(id)));
    else store.recordAnswer(keys, correct);
  }
  if (correct) {
    const gain = q.retry ? XP_RETRY : XP_CORRECT;
    session.xp += gain;
    store.addXp(gain);
  }
}

function tutorSystemPrompt() {
  const language = { en: "English", cs: "Czech", sk: "Slovak" }[getLang()] ?? "English";
  const styleInstructions = {
    concise: "Give short, punchy explanations in 2-3 sentences unless the student explicitly asks for more detail.",
    detailed: "Give thorough biochemical or genomic breakdowns, connecting mechanisms and relevant details.",
    socratic: "Guide the student's reasoning with follow-up hints and questions rather than only stating conclusions.",
  };
  const style = styleInstructions[store.get().aiStyle] ? store.get().aiStyle : "concise";
  const custom = store.get().aiCustomPrompt.trim();
  return [
    "You are a bioinformatics tutor helping a university student prepare for Master's state examinations.",
    `Reply entirely in ${language}. ${styleInstructions[style]}`,
    "Use the official answer and reference explanation as ground truth and never contradict them.",
    "Format cleanly with short paragraphs and occasional lists only when useful. Avoid filler and repeated praise.",
    custom ? `Additional user instructions: ${custom}` : "",
    "Give personalized feedback on the initial answer, then respond to follow-up questions using the full conversation.",
  ].filter(Boolean).join("\n");
}

function tutorQuestionContext(q, submittedAnswer, correct) {
  const options = q.options?.map((option, i) => `${i + 1}. ${option.label}`).join("\n");
  const official = q.correctLabel ?? q.pairs?.map(pair => `${pair.left} → ${pair.right}`).join("\n") ?? "";
  return [
    `Question prompt: ${q.prompt}`,
    `Question stimulus: ${q.big || q.kind}`,
    `Question type/kind: ${q.type} / ${q.kind}`,
    options ? `Multiple-choice options:\n${options}` : "",
    `The student's exact submitted answer or match result:\n${submittedAnswer || "(no answer text)"}`,
    `Result: ${correct ? "CORRECT" : "WRONG"}`,
    `Official correct answer:\n${official || "See the matched pairs and reference explanation."}`,
    `Official static explanation:\n${q.explain || "Not provided."}`,
    "Explain why this specific answer was right or wrong. Address misconceptions shown by the submitted answer, and do not merely repeat the static explanation.",
  ].filter(Boolean).join("\n\n");
}

function renderLesson() {
  stopTutorChat();
  window.scrollTo(0, 0);
  const q = session.queue[0];
  const anki = session.lesson.plan === "anki";
  const state = { selected: null, locked: false, mode: "check" };
  const footer = h("footer", { class: "lfoot" });
  const checkBtn = h("button", { class: "btn primary big", disabled: true, onclick: () => submit() }, t("check"));
  footer.append(checkBtn);
  let body, options = [], input = null;
  let tutorController = null, tutorDisposed = false;
  let submittedAnswer = "";
  const matchAttempts = [];
  let queueController = null;
  cancelTutorChat = () => {
    tutorDisposed = true;
    tutorController?.abort();
    tutorController = null;
    queueController?.abort();
    queueController = null;
  };

  // The 4 Anki buttons: each shows the interval the scheduler would set, so the choice is informed.
  function ankiRatings(correct) {
    const preview = store.previewSrs(q.srsKey);
    const row = h("div", { class: "anki-ratings", role: "group", "aria-label": t("ankiTitle") },
      ["again", "hard", "good", "easy"].map((rating, i) => h("button", {
        class: `btn rating ${rating}${!correct && rating === "again" ? " suggested" : ""}`, type: "button",
        "data-rating": rating, "aria-label": `${t(rating)} – ${preview[rating]}`,
        onclick: () => rateAnki(rating),
      }, h("span", { class: "rating-key" }, String(i + 1)),
      h("span", { class: "rating-label" }, t(rating)),
      h("span", { class: "rating-next" }, preview[rating]))));
    return row;
  }

  // A rating is the only thing that moves an item: it schedules it, pays the XP and moves on.
  function rateAnki(rating) {
    stopTutorChat();
    const gain = rating === "good" || rating === "easy" ? XP_CORRECT : rating === "hard" ? XP_RETRY : 0;
    store.rateSrs(q.srsKey, rating);
    if (gain) { session.xp += gain; store.addXp(gain); }
    session.queue.shift();
    if (rating === "again") {
      // re-inserted later in this very round, so a lapse is practised again before the session ends
      session.queue.push({ ...q, retry: true, __correct: undefined });
    } else {
      session.done += 1;
    }
    if (!session.queue.length) return finishLesson();
    render();
  }

  // "Do not ask this question again": hides the question everywhere, drops it from this round (and any
  // queued retry copy of it) and moves straight on, so the progress bar stays honest.
  function muteCurrent() {
    const current = session?.queue[0];
    if (!current) return;
    stopTutorChat();
    const key = current.muteKey ?? current.srsKey;
    if (key) store.muteQuestion(key);
    if (current.aiQueueId) store.removeAiQuestion(current.aiQueueId);
    // the current question and every queued retry copy of it leave the round
    session.queue = key
      ? session.queue.filter(item => (item.muteKey ?? item.srsKey) !== key)
      : session.queue.slice(1);
    session.total = Math.max(session.done, session.total - 1);
    if (!session.queue.length) {
      if (session.done > 0) return finishLesson();
      session = null; ui = null; view = "home"; render();
      return;
    }
    render();
  }

  function showFeedback(correct) {
    state.locked = true; state.mode = "feedback";
    footer.className = "lfoot " + (correct ? "good" : "bad");
    // Deterministic grading and the trusted explanation always render before any optional AI content.
    const feedback = h("div", { class: "fb", role: "status", "aria-live": "polite" },
      h("div", { class: "fb-title" }, icon(correct ? "check" : "x", 22), correct ? t("correct") : t("wrong")),
      !correct && q.correctLabel ? h("div", { class: "fb-answer" }, t("answerIs", { a: q.correctLabel })) : null,
      q.explain ? h("div", { class: "fb-explain" },
        h("b", { class: "fb-why" }, t("why")), h("span", { class: "fb-text" }, q.explain)) : null);
    // A mixed round rates the item instead of continuing: no single Next button there.
    const nextButton = anki
      ? null
      : h("button", { class: `btn big ${correct ? "primary" : "danger"}`, type: "button", onclick: advance }, t("next"));
    const ratings = anki ? ankiRatings(correct) : null;
    footer.replaceChildren(feedback, ...(ratings ? [ratings] : [nextButton]));
    // the AI panel is appended after the answer action, so the first .btn of the footer stays the answer action
    if (!store.get().aiKey) {
      footer.append(h("button", { class: "btn ai-setup", type: "button", onclick: openAiSettings }, t("aiSetup")));
    } else {
      const tutor = createTutorChat(correct);
      footer.append(tutor.element);
      tutor.start();
    }
    // a wrong answer suggests "Again", a right one leads with "Good"; any of the four stays available
    const focusTarget = ratings
      ? ratings.querySelector(".suggested") ?? ratings.querySelector(".rating.good") ?? ratings.firstChild
      : nextButton;
    focusTarget.focus();
  }

  function createTutorChat(correct) {
    const config = { ...store.get() };
    const chatHistory = [
      { role: "system", content: tutorSystemPrompt() },
      { role: "user", content: tutorQuestionContext(q, submittedAnswer, correct) },
    ];
    const log = h("div", { class: "ai-chat-log", role: "log", "aria-live": "polite", "aria-relevant": "additions" });
    const followUp = h("input", {
      class: "ai-follow-up", type: "text", placeholder: t("aiFollowUpPlaceholder"),
      autocomplete: "off", "aria-label": t("aiFollowUpPlaceholder"),
      onkeydown: e => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          sendFollowUp();
        }
      },
    });
    const sendButton = h("button", { class: "btn ai-send", type: "button", onclick: sendFollowUp }, t("aiSend"));
    const element = h("section", { class: "ai-chat", "aria-label": t("aiChatTitle") },
      h("div", { class: "ai-chat-head" }, icon("ai", 17), h("b", {}, t("aiChatTitle"))),
      log, h("div", { class: "ai-composer" }, followUp, sendButton));

    // The tutor answers in Markdown: it is rendered as HTML for the assistant, while everything the
    // learner types (and every error message) stays plain, escaped text.
    function appendMessage(role, text) {
      const bubble = h("div", { class: `ai-message ${role}` });
      if (role === "assistant") bubble.innerHTML = renderMarkdown(text);
      else bubble.textContent = text;
      log.append(bubble);
      log.scrollTop = log.scrollHeight;
      return bubble;
    }
    function setBusy(busy) {
      log.setAttribute("aria-busy", String(busy));
      followUp.disabled = busy;
      sendButton.disabled = busy || !followUp.value.trim();
    }

    async function requestTutor(followUpRequest = false) {
      tutorController?.abort();
      const controller = new AbortController();
      tutorController = controller;
      const messages = chatHistory.map(message => ({ ...message }));
      const loading = h("div", { class: "ai-loading", role: "status" },
        h("span", { class: "ai-spinner", "aria-hidden": "true" }), t("aiThinking"));
      log.append(loading);
      setBusy(true);
      try {
        const content = await sendChat({
          apiKey: config.aiKey, baseUrl: config.aiBaseUrl, model: config.aiModel, messages, signal: controller.signal,
        });
        if (tutorDisposed || controller.signal.aborted) return;
        chatHistory.push({ role: "assistant", content });
        appendMessage("assistant", content);
        if (followUpRequest) maybeGeneratePractice();
      } catch (error) {
        if (tutorDisposed || error?.name === "AbortError") return;
        const bubble = appendMessage("error", error.message);
        bubble.append(h("button", { class: "link ai-error-settings", type: "button", onclick: openAiSettings }, t("aiOpenSettings")));
      } finally {
        loading.remove();
        if (tutorController === controller) {
          tutorController = null;
          if (!tutorDisposed) setBusy(false);
        }
      }
    }

    // Opt-in and only on an explicit follow-up: the concept the student just asked about becomes a
    // question in their own practice queue. Failure is silent apart from a short note — the tutor
    // answer above it must never be affected.
    async function maybeGeneratePractice() {
      const settings = store.get();
      if (tutorDisposed || !settings.aiAdaptiveQueue || !settings.aiKey || !settings.aiModel) return;
      queueController?.abort();
      const controller = new AbortController();
      queueController = controller;
      const note = h("div", { class: "ai-queue-note", role: "status", "aria-live": "polite" },
        h("span", { class: "ai-spinner", "aria-hidden": "true" }), t("aiQueueGenerating"));
      log.append(note);
      log.scrollTop = log.scrollHeight;
      try {
        const questions = await generateTailoredQuestions({
          apiKey: settings.aiKey, baseUrl: settings.aiBaseUrl, model: settings.aiModel,
          lang: getLang(), chatHistory, signal: controller.signal,
        });
        if (tutorDisposed || controller.signal.aborted) return;
        const added = store.enqueueAiQuestions(questions);
        note.replaceChildren(h("span", {}, t("aiQueueAdded", { n: added })),
          h("span", { class: "muted" }, ` ${t("aiQueueOpen")}`));
      } catch (error) {
        if (tutorDisposed || error?.name === "AbortError") return;
        note.textContent = t("aiQueueFailed");
        note.classList.add("error");
      } finally {
        if (queueController === controller) queueController = null;
      }
    }

    function sendFollowUp() {
      const text = followUp.value.trim();
      if (!text || tutorController || tutorDisposed) return;
      chatHistory.push({ role: "user", content: text });
      appendMessage("user", text);
      followUp.value = "";
      requestTutor(true);
    }
    followUp.addEventListener("input", () => { sendButton.disabled = !followUp.value.trim() || Boolean(tutorController); });
    setBusy(false);
    return { element, start: requestTutor };
  }

  function advance() {
    stopTutorChat();
    session.queue.shift();
    if (q.__correct) session.done += 1;
    else session.queue.push({ ...q, retry: true, __correct: undefined });
    if (!session.queue.length) return finishLesson();
    render();
  }

  function submit() {
    if (state.locked) return;
    let correct;
    if (q.type === "choice") {
      correct = q.isCorrect(state.selected);
      submittedAnswer = q.options.find(option => option.id === state.selected)?.label ?? state.selected ?? "";
      options.forEach(b => {
        if (b.dataset.id === state.selected) b.classList.add(correct ? "good" : "bad");
        else if (!correct && q.isCorrect(b.dataset.id)) b.classList.add("good");
        b.disabled = true;
      });
    } else {
      correct = q.isCorrect(input.value);
      submittedAnswer = input.value;
      input.classList.add(correct ? "good" : "bad");
      input.disabled = true;
    }
    q.__correct = correct;
    recordResult(q, correct);
    showFeedback(correct);
  }

  // A mixed round shows where the item comes from and how well it is already known.
  function ankiBadge() {
    const entry = store.srsEntry(q.srsKey);
    const stateKey = entry.reps === 0 ? "badgeNew" : entry.intervalDays < 1 ? "badgeLearning" : "badgeReview";
    const stateClass = entry.reps === 0 ? "is-new" : entry.intervalDays < 1 ? "is-learning" : "is-review";
    return h("div", { class: "q-badge" },
      h("span", { class: "q-topic" }, q.topicLabel ?? t("ankiTitle")),
      h("span", { class: `q-state ${stateClass}` }, t(stateKey)),
      entry.reps > 0 ? h("span", { class: "q-interval" }, intervalText(entry.intervalDays)) : null);
  }

  const heading = h("div", { class: "q-head" },
    anki ? ankiBadge() : null,
    h("p", { class: "q-prompt" }, q.prompt),
    q.big ? h("div", { class: `q-big ${q.bigStyle ?? "word"}` }, q.big) : null);

  const structureHost = q.smiles ? h("div", { class: "structure-host q-structure" }) : null;

  if (q.type === "choice") {
    options = q.options.map((o, i) => h("button", {
      class: `opt ${q.optStyle ?? "word"}`, "data-id": o.id,
      onclick: () => {
        if (state.locked) return;
        state.selected = o.id;
        options.forEach(b => b.classList.toggle("sel", b === options[i]));
        checkBtn.disabled = false;
      },
    }, h("span", { class: "key-hint" }, String(i + 1)), o.label));
    body = h("div", { class: `opts n${options.length}${q.wide ? " wide" : ""}` }, options);
  } else if (q.type === "type") {
    // one-letter answers: press a key and it is checked at once (the pad is for touch screens)
    input = h("input", {
      type: "text", class: q.single ? "answer single" : "answer", placeholder: q.single ? "?" : t("typeHere"),
      autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false",
      maxlength: q.single ? "1" : null, inputmode: q.single ? "none" : null,
      oninput: () => {
        if (!q.single) { checkBtn.disabled = !input.value.trim(); return; }
        if (/^[A-Za-z]$/.test(input.value)) submit();
        else input.value = "";
      },
    });
    const pad = q.single ? h("div", { class: "pad" }, [...aas].sort((a, b) => a.one.localeCompare(b.one)).map(a =>
      h("button", { class: "padkey", onclick: () => { if (!state.locked) { input.value = a.one; submit(); } } }, a.one))) : null;
    body = h("div", { class: "typebox" }, input, pad);
    if (q.single) footer.replaceChildren(h("span", { class: "muted hint" }, t("pressKey")));
  } else {
    body = buildMatch();
    footer.replaceChildren();               // a match round has no Check button; it ends when all pairs are joined
  }

  function buildMatch() {
    const wrong = new Set(), matched = new Set();
    let left = null;
    const rights = [...q.pairs].sort(() => Math.random() - 0.5);
    const mk = (side, pair) => h("button", { class: "opt match", "data-id": pair.id, onclick: e => click(side, pair, e.currentTarget) }, side === "l" ? pair.left : pair.right);
    const lefts = q.pairs.map(p => mk("l", p)), rbtn = rights.map(p => mk("r", p));
    function click(side, pair, el) {
      if (state.locked || matched.has(pair.id)) return;
      if (side === "l") {
        lefts.forEach(b => b.classList.remove("sel"));
        left = pair; el.classList.add("sel");
        return;
      }
      if (!left) return;
      if (left.id === pair.id) {
        matchAttempts.push(`${left.left} → ${pair.right} (correct)`);
        matched.add(pair.id);
        [...lefts, ...rbtn].filter(b => b.dataset.id === pair.id).forEach(b => { b.classList.remove("sel"); b.classList.add("good"); b.disabled = true; });
        left = null;
        if (matched.size === q.pairs.length) {
          submittedAnswer = matchAttempts.join("\n");
          q.__correct = wrong.size === 0;
          recordResult(q, q.__correct, wrong);
          showFeedback(q.__correct);
        }
      } else {
        matchAttempts.push(`${left.left} → ${pair.right} (incorrect match)`);
        wrong.add(left.id);
        el.classList.add("bad");
        setTimeout(() => el.classList.remove("bad"), 450);
      }
    }
    return h("div", { class: "matchgrid" }, h("div", {}, lefts), h("div", {}, rbtn));
  }

  const screen = h("div", { class: "lesson" },
    h("div", { class: "ltop" },
      h("button", { class: "icon-btn", "aria-label": t("quit"), onclick: quit }, icon("x", 22)),
      h("div", { class: "bar" }, h("i", { style: `width:${100 * session.done / session.total}%` })),
      // every mode (normal lessons and mixed rounds alike) can hide the question on screen for good
      h("button", {
        class: "icon-btn dont-ask", "aria-label": t("dontAskAgain"), title: t("dontAskAgain"), onclick: muteCurrent,
      }, icon("eyeOff", 20))),
    h("main", { class: "lmain" }, heading, structureHost, body),
    footer);
  app.replaceChildren(screen);
  if (structureHost) drawStructure(structureHost, q.smiles);
  if (input) input.focus();

  ui = {
    enter() {
      // in a mixed round Enter/Space mean the Anki default: Good
      if (state.mode === "feedback") (anki ? rateAnki("good") : advance());
      else if (!checkBtn.disabled && q.type !== "match") submit();
    },
    digit(n) {
      // 1-4 rate the item in a mixed round; in every other lesson they pick a multiple-choice option
      if (anki && state.mode === "feedback") {
        const rating = ["again", "hard", "good", "easy"][n - 1];
        if (rating) rateAnki(rating);
        return;
      }
      if (q.type === "choice" && !state.locked && options[n - 1]) options[n - 1].click();
    },
  };
}

function finishLesson() {
  const accuracy = session.firstTotal ? session.firstCorrect / session.firstTotal : 1;
  const stars = accuracy >= 0.9 ? 3 : accuracy >= 0.7 ? 2 : 1;
  // scaled by the round length: a tailored-practice round can hold a single question, and it must not
  // pay the full lesson bonus
  const bonus = Math.round((20 + (accuracy === 1 ? 10 : 0)) * Math.min(1, session.total / ROUND_SIZE));
  store.addXp(bonus);                       // also updates the daily streak
  session.xp += bonus;
  // a mixed round is not a lesson of the path, so it must not unlock the next node
  if (!["review", "codonreview", "aiqueue", "anki"].includes(session.lesson.plan)) store.completeLesson(session.lesson.id, stars);
  session.result = { accuracy, stars };
  view = "result";
  ui = null;
  render();
}

function renderResult() {
  window.scrollTo(0, 0);
  const { accuracy, stars } = session.result;
  const lesson = session.lesson;
  app.replaceChildren(h("div", { class: "result" },
    h("div", { class: "trophy" }, [1, 2, 3].map(n => h("span", { class: n <= stars ? "on" : "" }, icon("star", 54)))),
    h("h1", {}, t("complete")),
    h("div", { class: "result-stats" },
      h("div", {}, h("b", {}, `${Math.round(accuracy * 100)}%`), h("span", { class: "muted" }, t("accuracy"))),
      h("div", {}, h("b", {}, `+${session.xp}`), h("span", { class: "muted" }, t("xpEarned"))),
      h("div", {}, h("b", {}, String(store.currentStreak())), h("span", { class: "muted" }, t("days")))),
    h("div", { class: "result-actions" },
      h("button", { class: "btn primary big", onclick: () => { session = null; view = "home"; render(); } }, t("toPath")),
      h("button", { class: "btn big", onclick: () => startSession(lesson) }, t("practiseAgain")))));
}

// --- genetic code: codon wheel ---------------------------------------------------------------------
const wheel = { bases: ["A", "U", "G"], aa: null };   // picked bases (1st, 2nd, 3rd) and an amino acid to list
const RING_RADII = [0.4, 0.3, 0.19];

function openWheel() { view = "wheel"; render(); }

function renderWheel() {
  const codon = wheel.bases.join("");
  const one = GENETIC_CODE[codon];
  const stop = one === "*";
  const name = stop ? t("aa_stop") : nameOf(byOne[one]);
  const picked = wheel.aa ? codonsOf(wheel.aa) : [];

  const ring = (radius, index) => [
    h("div", { class: "band", style: `width:calc(var(--u) * ${2 * radius + 0.13});height:calc(var(--u) * ${2 * radius + 0.13})` }),
    ...BASES.map((b, i) => h("button", {
      class: `base${wheel.bases[index] === b ? " on" : ""}`, style: `--i:${i};--r:${radius}`,
      "aria-label": `${t("codon")} ${index + 1}: ${b}`,
      onclick: () => { wheel.bases[index] = b; wheel.aa = null; render(); },
    }, b)),
  ];

  app.replaceChildren(h("div", { class: "page" },
    toolHeader("tool_wheel", "wheel_hint"),
    h("section", { class: "block" },
      h("div", { class: "readout" },
        h("span", { class: "rd-codon" }, codon),
        h("span", { class: "rd-arrow" }, "→"),
        h("div", { class: "rd-aa" },
          h("b", { class: stop ? "stop" : "" }, name),
          h("span", { class: "muted" }, stop ? "*" : one)),
        codon === START_CODON ? h("span", { class: "tag" }, t("wheel_start")) : null),
      h("div", { class: "wheel" },
        RING_RADII.flatMap((r, i) => ring(r, i)),
        h("div", { class: "wheel-center" }, h("b", { class: stop ? "stop" : "" }, stop ? "*" : one))),
      h("p", { class: "muted center" }, t("wheel_hint")),
      h("div", { class: "aapick" }, Object.keys(byOne).sort().map(o => h("button", {
        class: `aa-chip${wheel.aa === o ? " on" : ""}`, title: nameOf(byOne[o]),
        onclick: () => { wheel.aa = wheel.aa === o ? null : o; render(); },
      }, o))),
      wheel.aa ? h("div", { class: "codonlist" },
        h("p", { class: "muted" }, `${nameOf(byOne[wheel.aa])} · ${t("wheel_ncodons", { n: picked.length })}`),
        h("div", { class: "codonchips" }, picked.map(c => h("button", {
          class: `codonchip${codon === c ? " on" : ""}`,
          onclick: () => { wheel.bases = c.split(""); render(); },
        }, c)))) : h("p", { class: "muted center" }, t("wheel_pick")))));
}

// --- genetic code: translate & mutate (real TP53 mRNA from Ensembl) ---------------------------------
// ENST00000269305 = the main TP53 transcript (MANE Select). The Ensembl CDN sometimes answers without
// a CORS header, so the US mirror is tried as well before giving up. Ensembl returns DNA (T), we show mRNA (U).
const TP53_CDNA_URLS = [
  "https://rest.ensembl.org/sequence/id/ENST00000269305?type=cdna;content-type=text/plain",
  "https://useast.ensembl.org/sequence/id/ENST00000269305?type=cdna;content-type=text/plain",
];
const TR_WINDOW = 240;                 // nucleotides shown per reading frame
let transcript = null;                 // { status, seq, original, firstStart, orfLen, start, frame, win, deleted, lost }

async function fetchCdna() {
  let lastError;
  for (const url of TP53_CDNA_URLS) {
    try {
      const res = await fetch(url, { headers: { "Content-Type": "text/plain" } });
      if (!res.ok) throw new Error(String(res.status));
      const dna = (await res.text()).replace(/\s+/g, "").toUpperCase();
      if (!/^[ACGTU]+$/.test(dna)) throw new Error("unexpected sequence");
      return dna;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

function openTranslate() {
  view = "translate";
  if (!transcript || transcript.status === "error") loadTranscript();
  else render();
}

async function loadTranscript() {
  transcript = { status: "loading" };
  if (view === "translate") render();
  try {
    const seq = (await fetchCdna()).replace(/T/g, "U");
    const firstStart = seq.indexOf(START_CODON);
    const orf = firstStart < 0 ? null : translate(seq.slice(firstStart));
    transcript = {
      status: "ready", seq, original: seq, firstStart,
      orfLen: orf && orf.stop != null ? orf.stop : null,    // AUG -> stop distance of the real ORF
      start: null, frame: null, win: 0, deleted: 0, lost: false,
    };
  } catch (e) {
    transcript = { status: "error" };
  }
  if (view === "translate") render();
}

// protein and absolute stop index of the ORF that starts at `start`
function orfAt(seq, start) {
  if (start == null) return null;
  const res = translate(seq.slice(start));
  return { protein: res.protein, stop: res.stop == null ? null : start + res.stop };
}

function lockFrame(index) {
  if (transcript.seq.slice(index, index + 3) !== START_CODON) return;
  transcript.start = index;
  transcript.frame = index % 3;
  transcript.win = Math.max(0, index - 30);
  transcript.lost = false;
  render();
}

function deleteNt(index) {
  const tr = transcript;
  if (tr.status !== "ready" || index < 0 || index >= tr.seq.length) return;
  tr.seq = tr.seq.slice(0, index) + tr.seq.slice(index + 1);
  tr.deleted += 1;
  if (tr.start != null) {
    if (index < tr.start) {
      tr.start -= 1;                                        // everything before the AUG shifts by one
      tr.frame = tr.start % 3;                              // ...so the AUG now sits in another reading frame
    }
    if (tr.seq.slice(tr.start, tr.start + 3) !== START_CODON) {
      tr.start = null; tr.frame = null; tr.lost = true;     // the start codon itself was hit
    } else {
      // a frameshift usually stops soon: move the window so the new premature stop is visible
      const orf = orfAt(tr.seq, tr.start);
      if (orf && orf.stop != null && tr.orfLen != null && (orf.stop - tr.start) < tr.orfLen)
        tr.win = Math.max(0, Math.min(Math.max(0, tr.seq.length - TR_WINDOW), orf.stop - Math.round(TR_WINDOW * .6)));
    }
  }
  render();
}

function resetTranscript() {
  const tr = transcript;
  tr.seq = tr.original; tr.deleted = 0;
  tr.start = null; tr.frame = null; tr.win = 0; tr.lost = false;
  render();
}

// one tier of the 3-frame visualizer: codons of frame `f` inside the visible window
function tier(tr, f, orf, premature) {
  const locked = tr.frame === f;
  const end = Math.min(tr.seq.length, tr.win + TR_WINDOW);
  const first = tr.win + ((((f - tr.win) % 3) + 3) % 3);     // first codon of this frame inside the window
  const cells = [];
  // `i` must be declared in the loop head: every codon captures its own value for the click handlers
  for (let i = first; i + 3 <= end; i += 3) {
    const codon = tr.seq.slice(i, i + 3);
    const one = GENETIC_CODE[codon];
    const start = codon === START_CODON;
    const stop = one === "*";
    const pre = locked && orf && orf.stop === i && (i - tr.start) < tr.orfLen;
    cells.push(h("span", { class: `codon${start ? " start" : ""}${stop ? " stop" : ""}${pre ? " premature" : ""}` },
      h("span", { class: "nts" }, [0, 1, 2].map(j => h("button", {
        class: "nt", title: start ? t("tr_lock") : t("tr_hint"),
        onclick: () => (start ? lockFrame(i) : deleteNt(i + j)),
      }, tr.seq[i + j]))),
      h("span", { class: "aa" }, stop ? "*" : one)));
    if (pre) cells.push(h("span", { class: "prem-tag" }, t("tr_premature")));
  }
  return h("div", { class: `tier${locked ? " on" : ""}` },
    h("div", { class: "tier-head" },
      h("b", {}, t("tr_frame", { n: f + 1 })),
      locked ? h("span", { class: "state" }, icon("lock", 13), t("tr_locked")) : null),
    h("div", { class: "seq-row" }, cells.length ? cells : h("span", { class: "muted" }, "…")));
}

function renderTranslate() {
  const tr = transcript;
  if (!tr || tr.status === "loading")
    return app.replaceChildren(h("div", { class: "page" }, toolHeader("tool_translate", "tr_summary"),
      h("p", { class: "muted" }, t("tr_loading"))));
  if (tr.status === "error")
    return app.replaceChildren(h("div", { class: "page" }, toolHeader("tool_translate", "tr_summary"),
      h("section", { class: "block" }, h("p", {}, t("tr_error")),
        h("button", { class: "btn primary", onclick: loadTranscript }, t("tr_retry")))));

  const orf = orfAt(tr.seq, tr.start);
  const premature = Boolean(orf && orf.stop != null && tr.orfLen && (orf.stop - tr.start) < tr.orfLen);
  const maxWin = Math.max(0, tr.seq.length - TR_WINDOW);
  const shift = d => { tr.win = Math.min(maxWin, Math.max(0, tr.win + d)); render(); };

  const meta = h("div", { class: "chips" },
    h("span", { class: "chip" }, h("b", {}, String(tr.seq.length)), h("span", { class: "muted" }, "nt")),
    h("span", { class: "chip" }, h("b", {}, String(tr.deleted)), h("span", { class: "muted" }, t("tr_deleted"))),
    h("span", { class: "chip" }, tr.frame == null ? t("tr_unlocked") : t("tr_locked")),
    premature ? h("span", { class: "chip bad" }, t("tr_premature")) : null);

  const nav = h("div", { class: "tr-nav" },
    h("button", { class: "btn", disabled: tr.win <= 0, onclick: () => shift(-TR_WINDOW) }, `◀ ${t("tr_prev")}`),
    h("span", { class: "muted" }, t("tr_window", { from: tr.win + 1, to: Math.min(tr.seq.length, tr.win + TR_WINDOW), len: tr.seq.length })),
    h("button", { class: "btn", disabled: tr.win >= maxWin, onclick: () => shift(TR_WINDOW) }, `${t("tr_next")} ▶`));

  const actions = h("div", { class: "tr-actions" },
    h("button", { class: "btn", disabled: tr.deleted === 0, onclick: resetTranscript }, t("tr_reset")),
    tr.start != null
      ? h("button", { class: "btn", onclick: () => { tr.start = null; tr.frame = null; render(); } }, t("tr_unlock"))
      : h("button", { class: "btn", disabled: tr.firstStart < 0, onclick: () => lockFrame(tr.seq.indexOf(START_CODON)) }, t("tr_jump")));

  const protein = orf ? h("div", { class: "protein" },
    h("div", { class: "prot-head" }, h("b", {}, t("tr_aa")), h("span", { class: "muted" }, t("tr_len", { n: orf.protein.length }))),
    h("div", { class: "prot-seq" }, orf.protein)) : null;

  app.replaceChildren(h("div", { class: "page" },
    toolHeader("tool_translate", "tr_summary"),
    h("section", { class: "block" },
      meta,
      h("p", { class: "muted" }, tr.lost ? t("tr_lost") : t("tr_hint")),
      h("div", { class: "tiers" }, [0, 1, 2].map(f => tier(tr, f, orf, premature))),
      nav, actions, protein)));
}

// --- amino acids: letter sprint ----------------------------------------------------------------------
let sprint = null;                     // { game, started, time, flash, record }
let sprintTimer = null;

const formatTime = ms => {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};
const stopSprintTimer = () => { clearInterval(sprintTimer); sprintTimer = null; };

function openSprint() {
  stopSprintTimer();
  const game = createSprint({ letters: aas.map(a => a.one) });
  sprint = { game, started: performance.now(), time: null, flash: false, record: false };
  sprintTimer = setInterval(() => {
    const el = document.getElementById("sp-time");
    if (el) el.textContent = formatTime(performance.now() - sprint.started);
  }, 100);
  view = "sprint";
  window.scrollTo(0, 0);
  render();
}

function pressSprint(key) {
  const { game } = sprint;
  const res = game.answer(key);
  if (!res) return;
  if (res.first) {
    const correct = res.result === "correct";
    store.recordAnswer([res.target], correct);
    if (correct) store.addXp(XP_SPRINT);
  }
  sprint.flash = res.result === "correct";
  if (game.finished()) {
    stopSprintTimer();
    sprint.time = performance.now() - sprint.started;
    sprint.record = store.finishSprint(sprint.time);
  }
  render();
}

function renderSprint() {
  const { game } = sprint;
  const head = toolHeader("tool_sprint", "sprint_sub");
  const best = store.get().sprint.best;

  if (game.finished()) {
    const missed = game.missed();
    const stat = (value, label) => h("div", {}, h("b", {}, value), h("span", { class: "muted" }, t(label)));
    return app.replaceChildren(h("div", { class: "page" }, head,
      h("section", { class: "block sp-end" },
        h("h2", {}, sprint.record ? t("sprint_record") : t("sprint_done")),
        h("div", { class: "result-stats" },
          stat(formatTime(sprint.time), "sprint_time"), stat(formatTime(best), "sprint_best"),
          stat(`${Math.round(100 * game.firstTryCorrect() / game.total)}%`, "accuracy")),
        missed.length
          ? h("div", { class: "block" }, h("p", { class: "muted" }, t("sprint_missed")),
            h("div", { class: "codonchips" }, missed.map(one => h("span", { class: "codonchip" }, `${one} · ${nameOf(byOne[one])}`))))
          : h("p", {}, t("sprint_clean")),
        h("div", { class: "result-actions" },
          h("button", { class: "btn primary big", onclick: openSprint }, t("practiseAgain")),
          h("button", { class: "btn big", onclick: backHome }, t("toPath"))))));
  }

  const a = byOne[game.current()];
  const wrong = game.correcting();
  app.replaceChildren(h("div", { class: "page" }, head,
    h("section", { class: "block" },
      h("div", { class: "chips sp-stats" },
        h("span", { class: "chip" }, h("b", {}, `${game.done()} / ${game.total}`)),
        h("span", { class: "chip" }, h("b", {}, String(game.mistakes())), h("span", { class: "muted" }, t("sprint_mistakes"))),
        best ? h("span", { class: "chip" }, h("span", { class: "muted" }, t("sprint_best")), h("b", {}, formatTime(best))) : null),
      h("div", { class: "bar sp-bar" }, h("i", { style: `width:${100 * game.done() / game.total}%` })),
      h("div", { class: "sp-time", id: "sp-time", role: "timer", "aria-label": t("sprint_time") }, formatTime(performance.now() - sprint.started)),
      h("div", { class: `sp-card${wrong ? " bad" : sprint.flash ? " good" : ""}`, role: "status", "aria-live": "polite" },
        h("b", { class: "sp-name" }, nameOf(a)),
        wrong ? h("span", { class: "sp-fix" }, t("sprint_fix", { one: a.one, three: a.three }))
          : h("span", { class: "muted" }, t("pressKey"))),
      h("div", { class: "pad" }, Object.keys(byOne).sort().map(one => h("button", { class: "padkey", onclick: () => pressSprint(one) }, one))))));
}

// --- main -----------------------------------------------------------------------------------------------------
function render() {
  if (view !== "sprint") stopSprintTimer();
  if (view === "lesson" && session) renderLesson();
  else if (view === "result" && session) renderResult();
  else if (view === "wheel") renderWheel();
  else if (view === "translate") renderTranslate();
  else if (view === "sprint") renderSprint();
  else renderHome();
}

// a form field or a dialog owns the keyboard: digits there are text, not answers
const isTypingTarget = el => Boolean(el) && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);

function onKey(e) {
  // an open dialog owns the keyboard, and a handler that already acted (the AI chat composer) stops here
  if (document.querySelector(".overlay") || e.defaultPrevented) return;
  if (view === "wheel" || view === "translate") { if (e.key === "Escape") backHome(); return; }
  if (view === "sprint") {
    if (e.key === "Escape") backHome();
    else if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && /^[a-z]$/i.test(e.key)) pressSprint(e.key.toUpperCase());
    return;
  }
  if (view !== "lesson" || !ui || e.metaKey || e.ctrlKey) return;
  // Enter must also work while the answer input has the focus (typed amino acid names are submitted this way)
  if (e.key === "Enter") { e.preventDefault(); ui.enter(); }
  // 1-4 also rate an item in a mixed round, unless the learner is typing in the tutor chat
  else if (/^[1-9]$/.test(e.key) && !isTypingTarget(e.target)) ui.digit(Number(e.key));
}

async function init() {
  store.load();
  setLang(store.get().lang);
  applyTheme();
  try {
    const res = await fetch("data/amino_acids.json");
    if (!res.ok) throw new Error(res.status);
    aas = await res.json();
    byOne = Object.fromEntries(aas.map(a => [a.one, a]));
  } catch (e) {
    app.textContent = t("dataError");
    return;
  }
  document.addEventListener("keydown", onKey);
  render();
}

// js/tests.js imports renderMarkdown from this module; without the app shell there is nothing to start
if (app) init();
